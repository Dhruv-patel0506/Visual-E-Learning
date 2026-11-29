// Minimal, typed bridge. The renderer gets no Node access and never sees provider keys (only the user's JWT).
import { contextBridge, ipcRenderer } from "electron";

export interface DisplayInfo { x: number; y: number; width: number; height: number; scaleFactor: number; id: number }
export type Hotkey = "ask" | "draw" | "clear";

const api = {
  setInteractive: (on: boolean): Promise<void> => ipcRenderer.invoke("overlay:set-interactive", on),
  getDisplay: (): Promise<DisplayInfo> => ipcRenderer.invoke("display:info"),
  capture: (): Promise<string> => ipcRenderer.invoke("screen:capture"),
  getToken: (): Promise<string | null> => ipcRenderer.invoke("token:get"),
  setToken: (token: string | null): Promise<void> => ipcRenderer.invoke("token:set", token),
  getConfig: (): Promise<{ serverUrl: string }> => ipcRenderer.invoke("config:get"),
  setConfig: (cfg: { serverUrl: string }): Promise<void> => ipcRenderer.invoke("config:set", cfg),
  onHotkey: (cb: (name: Hotkey) => void): (() => void) => {
    const fn = (_e: unknown, name: Hotkey) => cb(name);
    ipcRenderer.on("hotkey", fn);
    return () => ipcRenderer.removeListener("hotkey", fn);
  },
  onDisplayChanged: (cb: (d: DisplayInfo) => void): (() => void) => {
    const fn = (_e: unknown, d: DisplayInfo) => cb(d);
    ipcRenderer.on("display-changed", fn);
    return () => ipcRenderer.removeListener("display-changed", fn);
  },
  onHotkeysFailed: (cb: (keys: string[]) => void): void => { ipcRenderer.on("hotkeys-failed", (_e, k: string[]) => cb(k)); },
};

contextBridge.exposeInMainWorld("tutor", api);
export type TutorBridge = typeof api;
