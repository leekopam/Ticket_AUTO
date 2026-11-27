'use strict';
// 화면에 노출하는 최소 API. 토큰은 여기서만 전달하며 URL·저장소에 남기지 않는다.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ticketDesktop', {
  getConnection: () => ipcRenderer.invoke('backend:connection'),
  retryBackend: () => ipcRenderer.invoke('backend:retry'),
  onBackendStatus: (listener) => {
    const handler = (_event, status) => listener(status);
    ipcRenderer.on('backend:status', handler);
    return () => ipcRenderer.removeListener('backend:status', handler);
  },
  log: (message) => ipcRenderer.send('log:renderer', String(message)),
});
