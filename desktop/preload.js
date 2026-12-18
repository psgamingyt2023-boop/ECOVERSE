'use strict';

/*
 * The only bridge between the window and the app's own code. Everything the
 * screens can do is listed here; the window itself has no access to the file
 * system, no Node, and no way to reach the records except through these calls.
 *
 * Each call returns { ok, data } or { ok: false, error } rather than throwing,
 * because an Error thrown across this bridge loses its message on the way.
 */

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  signIn: (username, password) => invoke('auth:signIn', { username, password }),
  signOut: () => invoke('auth:signOut'),
  changePassword: (currentPassword, newPassword) => invoke('auth:changePassword', { currentPassword, newPassword }),
  state: () => invoke('library:state'),
  mutate: (op) => invoke('library:mutate', op),
  info: () => invoke('library:info'),
  chooseFolder: () => invoke('library:chooseFolder'),
  testSettings: (payload) => invoke('settings:test', payload),
  saveSettings: (payload) => invoke('settings:save', payload)
});
