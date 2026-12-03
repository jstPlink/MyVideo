const { contextBridge, ipcRenderer } = require('electron');

// API minima esposta alle pagine: la web UI la usa per aprire i video in VLC e per l'aggiornamento
// con un click (Impostazioni); le pagine locali (setup/offline) per configurare il server.
contextBridge.exposeInMainWorld('myvideoDesktop', {
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
  getVersion: () => ipcRenderer.invoke('get-version'),
  installUpdate: (asset) => ipcRenderer.invoke('install-update', asset),
  onUpdateProgress: (cb) => {
    const fn = (e, pct) => cb(pct);
    ipcRenderer.on('update-progress', fn);
    return () => ipcRenderer.removeListener('update-progress', fn);
  },
  openInVlc: (url) => ipcRenderer.invoke('open-in-vlc', url),
  getServer: () => ipcRenderer.invoke('get-server'),
  saveServer: (url) => ipcRenderer.invoke('save-server', url),
  changeServer: () => ipcRenderer.invoke('change-server'),
  retry: () => ipcRenderer.invoke('retry'),
});
