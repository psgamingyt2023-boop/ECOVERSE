'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { RecordsFile } = require('./store');
const { CloudRecords } = require('./cloud');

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
  return path.join(app.getPath('documents'), 'Banasthali Library', 'library-records.json');
}

function loadConfig() {
  configPath = path.join(app.getPath('userData'), 'settings.json');
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    config = {};
  }
  if (config.mode !== 'cloud') config.mode = 'folder';
  if (!config.dataFile) config.dataFile = defaultDataFile();
  if (!config.cloud || typeof config.cloud !== 'object') {
    config.cloud = { host: '', port: 5432, database: 'postgres', user: '', password: '', ssl: true };
  }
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

// The database password is kept encrypted with the operating system's own
// keychain where that is available, so it is not sitting in a text file.
function readCloudPassword() {
  const stored = (config.cloud && config.cloud.password) || '';
  if (!stored) return '';
  if (!stored.startsWith('enc:')) return stored;   // older settings file
  try {
    if (!safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
  } catch (err) {
    return '';
  }
}

function writeCloudPassword(plain) {
  if (!plain) { config.cloud.password = ''; return; }
  try {
    if (safeStorage.isEncryptionAvailable()) {
      config.cloud.password = 'enc:' + safeStorage.encryptString(String(plain)).toString('base64');
      return;
    }
  } catch (err) { /* fall through to plain */ }
  config.cloud.password = String(plain);
}

function cloudSettings() {
  const c = config.cloud || {};
  return {
    host: c.host,
    port: c.port || 5432,
    database: c.database || 'postgres',
    user: c.user,
    password: readCloudPassword(),
    ssl: c.ssl !== false
  };
}

function makeRecords() {
  if (records && typeof records.close === 'function') {
    try { records.close(); } catch (err) { /* nothing to close */ }
  }
  if (config.mode === 'cloud') {
    records = new CloudRecords(cloudSettings());
  } else {
    records = new RecordsFile(config.dataFile);
  }
}

function settingsSummary() {
  return {
    mode: config.mode,
    dataFile: config.dataFile,
    dataDir: path.dirname(config.dataFile),
    version: app.getVersion(),
    defaultDataFile: defaultDataFile(),
    cloud: {
      host: (config.cloud && config.cloud.host) || '',
      port: (config.cloud && config.cloud.port) || 5432,
      database: (config.cloud && config.cloud.database) || 'postgres',
      user: (config.cloud && config.cloud.user) || '',
      ssl: !config.cloud || config.cloud.ssl !== false,
      hasPassword: !!readCloudPassword()
    }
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
    title: 'Library Records — Banasthali School',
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

handle('library:chooseFolder', async () => {
  requireUnlocked();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose the folder that holds the records',
    message: 'Pick a folder on this PC, or a shared folder so every PC uses the same records.',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) return { canceled: true, dataFile: config.dataFile };

  const chosen = path.join(result.filePaths[0], 'library-records.json');
  if (!fs.existsSync(chosen)) {
    try {
      fs.mkdirSync(path.dirname(chosen), { recursive: true });
      const current = records.snapshot();
      if (current && (current.books.length || current.issues.length)) {
        fs.writeFileSync(chosen, JSON.stringify(current, null, 2), 'utf8');
      }
    } catch (err) {
      throw new Error('That folder cannot be written to: ' + err.message);
    }
  }
  config.dataFile = chosen;
  saveConfig();
  makeRecords();
  return { canceled: false, dataFile: chosen };
});

// Test the online database without saving anything.
handle('settings:test', async (payload) => {
  requireUnlocked();
  const cloud = payload.cloud || {};
  const password = cloud.password ? String(cloud.password) : readCloudPassword();
  const probe = new CloudRecords({
    host: cloud.host,
    port: cloud.port || 5432,
    database: cloud.database || 'postgres',
    user: cloud.user,
    password,
    ssl: cloud.ssl !== false
  });
  try {
    await probe.ready();
    const state = await probe.snapshot();
    return { books: state.books.length, issues: state.issues.length };
  } finally {
    try { await probe.close(); } catch (err) { /* already closed */ }
  }
});

handle('settings:save', async (payload) => {
  requireUnlocked();
  const mode = payload.mode === 'cloud' ? 'cloud' : 'folder';

  if (mode === 'cloud') {
    const cloud = payload.cloud || {};
    if (!cloud.host) throw new Error('Enter the database host.');
    if (!cloud.user) throw new Error('Enter the database user.');
    // No password is not an error on its own: some databases accept the
    // connection without one. The connection attempt says so if it does not.
    config.cloud = {
      host: String(cloud.host).trim(),
      port: Number(cloud.port) || 5432,
      database: String(cloud.database || 'postgres').trim(),
      user: String(cloud.user).trim(),
      ssl: cloud.ssl !== false,
      password: (config.cloud && config.cloud.password) || ''
    };
    if (cloud.password) writeCloudPassword(cloud.password);
  }

  config.mode = mode;
  saveConfig();
  makeRecords();

  // Prove the choice works before the window reloads into it.
  const state = await records.snapshot();
  return { mode, books: state.books.length, issues: state.issues.length };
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
