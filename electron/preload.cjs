'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const api = {
  isDesktop: true,
  getAppInfo: () => ipcRenderer.invoke('fd:app-info'),
  loadWorkspace: () => ipcRenderer.invoke('fd:load-workspace'),
  saveWorkspace: (record) => ipcRenderer.invoke('fd:save-workspace', record),
  loadRuntime: () => ipcRenderer.invoke('fd:load-runtime'),
  saveRuntime: (runtime) => ipcRenderer.invoke('fd:save-runtime', runtime),
  openExternal: (url) => ipcRenderer.invoke('fd:open-external', url),
  openWebPair: (url) => ipcRenderer.invoke('fd:open-web-pair', url),
  radarFetch: (url) => ipcRenderer.invoke('fd:radar-fetch', url),
  saveTextFile: (defaultName, content) => ipcRenderer.invoke('fd:save-file', defaultName, content),
  setWorkspaceCode: (code) => ipcRenderer.invoke('fd:set-workspace-code', code),
};

contextBridge.exposeInMainWorld('focusDeck', Object.freeze(api));
