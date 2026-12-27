'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { RecordsFile, prepareFolder, catalogue } = require('./store');

const STAFF_USER = 'BPS';
const DEFAULT_PASSWORD = 'LIB2026';

let mainWindow = null;
let unlocked = false;
let records = null;
let configPath = null;
let config = null;

/* ---------- settings ---------- */

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function defaultDataFile() {
  return path.join(app.getPath('documents'), 'School Library', 'library-records.json');
}

/*
 * The app used to be called by the old name, which put its settings in a folder
 * of that name. Renaming the program would otherwise look like a first run -
 * a new password file and a new records folder - so the old settings are copied
 * across once, before anything is read. The records file itself is never moved:
 * the copied settings point at wherever it already is.
 */
const OLD_APP_FOLDER = 'Banasthali Library Records';

function migrateOldSettings() {
  const target = path.join(app.getPath('userData'), 'settings.json');
  try {
    if (fs.existsSync(target)) return false;
    const old = path.join(app.getPath('appData'), OLD_APP_FOLDER, 'settings.json');
    if (!fs.existsSync(old)) return false;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(old, target);
    return true;
  } catch (err) {
    return false;   // a failed copy must never stop the app from opening
  }
}

/*
 * The records folder used to be called by the old name too. A library that is
 * still in the old default folder is copied to the new one and switched over,
 * so the app never has to show the old name in its footer. Only that exact
 * default is touched: a folder someone chose for themselves, or a shared folder
 * on the network, stays exactly where it is.
 */
const OLD_LIBRARY_FOLDER = 'Banasthali Library';

function migrateRecordsFolder() {
  try {
    const oldDefault = path.join(app.getPath('documents'), OLD_LIBRARY_FOLDER, 'library-records.json');
    if (config.dataFile !== oldDefault) return false;      // a chosen folder stays put
    if (!fs.existsSync(oldDefault)) return false;          // nothing to move
    const nextDefault = defaultDataFile();
    if (fs.existsSync(nextDefault)) return false;          // already copied

    fs.mkdirSync(path.dirname(nextDefault), { recursive: true });
    fs.copyFileSync(oldDefault, nextDefault);
    const backup = oldDefault + '.backup';
    if (fs.existsSync(backup)) fs.copyFileSync(backup, nextDefault + '.backup');

    // Only switch over once the copy reads back as the same library. The old
    // folder is left alone, so there is still a copy if anything looks wrong.
    const before = JSON.parse(fs.readFileSync(oldDefault, 'utf8'));
    const after = JSON.parse(fs.readFileSync(nextDefault, 'utf8'));
    const same = JSON.stringify(before) === JSON.stringify(after);
    if (!same) return false;

    config.dataFile = nextDefault;
    return true;
  } catch (err) {
    return false;   // on any doubt, stay on the folder that already works
  }
}

function loadConfig() {
  migrateOldSettings();
  configPath = path.join(app.getPath('userData'), 'settings.json');
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    config = {};
  }
  if (!config.dataFile) config.dataFile = defaultDataFile();
  delete config.mode;
  delete config.cloud;
  migrateRecordsFolder();
  if (!config.passwordSalt || !config.passwordHash) {
    // First run: the staff password that was asked for, stored as a scrypt hash
    // so no file contains the password itself.
    config.passwordSalt = crypto.randomBytes(16).toString('hex');
    config.passwordHash = hashPassword(DEFAULT_PASSWORD, config.passwordSalt);
  }
  saveConfig();
  makeRecords();
}

function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  } catch (err) {
    // A read-only profile should not stop the app from working.
  }
}

function makeRecords() {
  records = new RecordsFile(config.dataFile);
}

function settingsSummary() {
  return {
    dataFile: config.dataFile,
    dataDir: path.dirname(config.dataFile),
    version: app.getVersion(),
    // Where this copy of the program lives, so the window can say it plainly.
    installDir: path.dirname(process.execPath),
    defaultDataFile: defaultDataFile()
  };
}

/* ---------- window ---------- */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 720,
    minHeight: 560,
    backgroundColor: '#ffffff',
    title: 'Library Records — School',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Never follow a link out of the app, but let the app reload itself.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL()) event.preventDefault();
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

/* ---------- ipc ---------- */

function requireUnlocked() {
  if (!unlocked) {
    const err = new Error('Sign in first.');
    err.userMessage = 'Sign in first.';
    throw err;
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, payload) => {
    try {
      return { ok: true, data: await fn(payload || {}) };
    } catch (err) {
      return { ok: false, error: (err && (err.userMessage || err.message)) || 'Something went wrong.' };
    }
  });
}

handle('auth:signIn', ({ username, password }) => {
  const userOk = String(username || '').trim().toUpperCase() === STAFF_USER;
  const passOk = hashPassword(password || '', config.passwordSalt) === config.passwordHash;
  if (!userOk || !passOk) throw new Error('That username and password do not match.');
  unlocked = true;
  return { signedIn: true };
});

handle('auth:signOut', () => {
  unlocked = false;
  return { signedIn: false };
});

handle('auth:changePassword', ({ currentPassword, newPassword }) => {
  requireUnlocked();
  if (hashPassword(currentPassword || '', config.passwordSalt) !== config.passwordHash) {
    throw new Error('The current password is not right.');
  }
  const next = String(newPassword || '');
  if (next.length < 6) throw new Error('Use at least 6 characters.');
  config.passwordSalt = crypto.randomBytes(16).toString('hex');
  config.passwordHash = hashPassword(next, config.passwordSalt);
  saveConfig();
  return { changed: true };
});

handle('library:state', async () => {
  requireUnlocked();
  return await records.snapshot();
});

handle('library:mutate', async (op) => {
  requireUnlocked();
  return await records.mutate(op);
});

handle('library:info', () => settingsSummary());

/*
 * Saving a spreadsheet. The window builds the workbook - it is the only side
 * that holds the rows - and this asks Windows where to put it and writes the
 * bytes. Nothing is written without the staff password, because every other
 * channel here is behind the same lock.
 */
handle('export:save', async (payload) => {
  // Also allowed in Student mode: the catalogue's own download writes a
  // spreadsheet the person chose a place for, and touches no record.
  const name = String((payload && payload.name) || 'library-records.xlsx')
    .replace(/[\\/:*?"<>|]/g, '-');
  const bytes = payload && payload.bytes;
  if (!bytes || !bytes.length) throw new Error('There was nothing to save.');
  if (bytes.length > 20 * 1024 * 1024) throw new Error('That file is too large to save.');

  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save the spreadsheet',
    defaultPath: path.join(app.getPath('downloads'), name),
    filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }]
  });
  if (result.canceled || !result.filePath) return { canceled: true };

  const target = /\.xlsx$/i.test(result.filePath) ? result.filePath : result.filePath + '.xlsx';
  await fs.promises.writeFile(target, Buffer.from(bytes));
  return { canceled: false, filePath: target };
});

/*
 * Student mode. This is the one read that works without the staff password,
 * because a student choosing Student on the first screen must be able to look a
 * book up. What comes back has the cost, the supplier and every id stripped out
 * in this process, and there is no write channel that follows it, so the window
 * showing this has nothing it could call to change a record.
 */
handle('catalogue:state', async () => {
  return catalogue(await records.snapshot());
});

handle('library:chooseFolder', async () => {
  requireUnlocked();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose the folder that holds the records',
    message: 'Pick a folder on this PC, or a shared folder so every PC uses the same records.',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) return { canceled: true, dataFile: config.dataFile };

  const chosen = path.join(result.filePaths[0], 'library-records.json');
  const current = await records.snapshot();
  const moved = await prepareFolder(chosen, current);
  config.dataFile = chosen;
  saveConfig();
  makeRecords();
  return { canceled: false, dataFile: chosen, outcome: moved.outcome, books: moved.books, issues: moved.issues, setAside: moved.setAside };
});

/* ---------- app ---------- */

Menu.setApplicationMenu(null);

app.whenReady().then(() => {
  loadConfig();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
