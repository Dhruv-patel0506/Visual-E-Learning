const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("liveboardSetup", { save: (v) => ipcRenderer.invoke("lb:save", v) });
