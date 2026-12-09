'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function cleanErrorMessage(err) {
  const raw = err && typeof err.message === 'string' ? err.message : String(err || 'Something went wrong.');
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
}

async function invoke(channel, payload) {
  try {
    return await ipcRenderer.invoke(channel, payload);
  } catch (err) {
    const error = new Error(cleanErrorMessage(err));
    error.name = 'AvocadoError';
    throw error;
  }
}

contextBridge.exposeInMainWorld('avocado', {
  getConfig: () => invoke('config:get'),
  callStatus: () => invoke('calling:status'),
  configureCalling: (settings) => invoke('calling:configure', settings),
  saveCallingNumbers: (numbers) => invoke('calling:set-numbers', numbers),
  startCalls: () => invoke('calling:start'),
  stopCalls: () => invoke('calling:stop'),
  syncSchedule: () => invoke('calling:sync'),
  previewCall: (question) => invoke('calling:preview', { question }),
  openSchedule: () => invoke('calling:website'),
  setServerUrl: (url) => invoke('config:set-server-url', { url }),
  setNotificationsEnabled: (enabled) => invoke('config:set-notifications', { enabled: Boolean(enabled) }),
  register: (input) => invoke('auth:register', input || {}),
  login: (input) => invoke('auth:login', input || {}),
  loginWithGoogle: () => invoke('auth:google'),
  logout: () => invoke('auth:logout'),
  getMe: () => invoke('auth:me'),
  getLatest: () => invoke('sync:latest'),
  listSnapshots: () => invoke('sync:list'),
  getSnapshot: (id) => invoke('sync:get', { id }),
  getDiff: (id, against) => invoke('sync:diff', { id, against }),
  deleteSnapshot: (id) => invoke('sync:delete', { id }),
  changePassword: (input) => invoke('auth:change-password', input || {}),
  exportSnapshot: (id) => invoke('sync:export', { id: id === undefined ? null : id }),
  getVersion: () => invoke('app:version')
});
