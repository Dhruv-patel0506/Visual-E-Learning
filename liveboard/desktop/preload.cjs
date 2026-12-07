// What the LiveBoard page may ask of the desktop app: a screenshot, letting clicks through, settings, quit.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("liveboardDesktop", {
  platform: process.platform,
  capture: () => ipcRenderer.invoke("lb:capture"),
  interactive: (on) => ipcRenderer.send("lb:interactive", !!on),
  settings: () => ipcRenderer.send("lb:settings"),
  quit: () => ipcRenderer.send("lb:quit"),
  onFocus: (cb) => { ipcRenderer.removeAllListeners("lb:focus"); ipcRenderer.on("lb:focus", () => cb()); },
});
