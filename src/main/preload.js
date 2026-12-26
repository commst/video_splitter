'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (name) => async (...args) => {
  const { ok, value, error } = await ipcRenderer.invoke(name, ...args);
  if (!ok) throw new Error(error);
  return value;
};

contextBridge.exposeInMainWorld('api', {
  pathOf: (file) => webUtils.getPathForFile(file),
  onEvent: (listener) => ipcRenderer.on('event', (_, name, data) => listener(name, data)),
  initialFile: call('initialFile'),
  chooseFile: call('chooseFile'),
  chooseFolder: call('chooseFolder'),
  openFolder: call('openFolder'),
  open: call('open'),
  preview: call('preview'),
  checkTargets: call('checkTargets'),
  save: call('save'),
  cancel: call('cancel'),
});
