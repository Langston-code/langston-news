const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  fetchFeeds: (source) => ipcRenderer.invoke('fetch-feeds', source),
  getFeedConfig: () => ipcRenderer.invoke('get-feed-config'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  // Authentication APIs
  openLogin: (service) => ipcRenderer.invoke('open-login', service),
  logout: (service) => ipcRenderer.invoke('logout', service),
  getAuthStatus: () => ipcRenderer.invoke('get-auth-status'),
  onAuthStatusChanged: (callback) => {
    ipcRenderer.on('auth-status-changed', (event, data) => callback(data));
  },
  debugCookies: (service) => ipcRenderer.invoke('debug-cookies', service),
  // URL launch support
  getPendingUrl: () => ipcRenderer.invoke('get-pending-url'),
  onOpenUrl: (callback) => {
    ipcRenderer.on('open-url', (event, url) => callback(url));
  }
});
