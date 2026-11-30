// Electron main process: transparent always-on-top overlay, click-through by default, global hotkeys,
// DPI-aware screen capture, encrypted token storage. No provider API keys ever reach the client.
import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, net, protocol, safeStorage, screen } from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DIST = path.join(__dirname, "..", "dist");
const userFile = (name: string) => path.join(app.getPath("userData"), name);
let win: BrowserWindow | null = null;

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

interface DisplayInfo { x: number; y: number; width: number; height: number; scaleFactor: number; id: number }

function primaryDisplay(): DisplayInfo {
  const d = screen.getPrimaryDisplay();
  return { ...d.bounds, scaleFactor: d.scaleFactor, id: d.id };
}

function createOverlay(): void {
  const d = primaryDisplay();
  win = new BrowserWindow({
    x: d.x, y: d.y, width: d.width, height: d.height,
    transparent: true, frame: false, resizable: false, movable: false, hasShadow: false, skipTaskbar: true,
    alwaysOnTop: true, fullscreenable: false, backgroundColor: "#00000000", show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true }); // clicks go to VS Code / Chrome / Excel underneath
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.once("ready-to-show", () => win?.showInactive());
  void win.loadURL("app://./index.html");
}

function registerAppProtocol(): void {
  protocol.handle("app", (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, "") || "index.html";
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST + path.sep) && file !== DIST) return new Response("forbidden", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

async function capturePrimary(): Promise<string> {
  const d = primaryDisplay();
  win?.hide(); // never capture our own drawings
  await new Promise((r) => setTimeout(r, 150));
  try {
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: Math.round(d.width * d.scaleFactor), height: Math.round(d.height * d.scaleFactor) },
    });
    const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
    if (!src) throw new Error("No screen source available");
    return src.thumbnail.resize({ width: 1280, quality: "good" }).toDataURL(); // PNG; the renderer re-encodes to WebP
  } finally {
    win?.showInactive();
  }
}

function sendHotkey(name: "ask" | "draw" | "clear"): void {
  if (name === "ask" && win) { // the student wants to type: take keyboard focus only now, never on mere hover
    win.setIgnoreMouseEvents(false);
    win.focus();
  }
  win?.webContents.send("hotkey", name);
}

function registerHotkeys(): string[] {
  const failed: string[] = [];
  const keys: [string, "ask" | "draw" | "clear"][] = [["Alt+Space", "ask"], ["Alt+D", "draw"], ["Alt+C", "clear"]];
  for (const [accel, name] of keys) if (!globalShortcut.register(accel, () => sendHotkey(name))) failed.push(accel);
  return failed;
}

function readJson<T>(name: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(userFile(name), "utf-8")) as T; } catch { return fallback; }
}

ipcMain.handle("overlay:set-interactive", (_e, interactive: boolean) => {
  if (!win) return;
  win.setIgnoreMouseEvents(!interactive, { forward: true }); // no focus(): hovering must not steal typing
});
ipcMain.handle("display:info", () => primaryDisplay());
ipcMain.handle("screen:capture", () => capturePrimary());
ipcMain.handle("token:get", () => {
  try {
    const buf = fs.readFileSync(userFile("session.bin"));
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : null;
  } catch { return null; }
});
ipcMain.handle("token:set", (_e, token: string | null) => {
  if (!token) { fs.rmSync(userFile("session.bin"), { force: true }); return; }
  if (!safeStorage.isEncryptionAvailable()) throw new Error("OS encryption unavailable; refusing to store the token");
  fs.writeFileSync(userFile("session.bin"), safeStorage.encryptString(token), { mode: 0o600 });
});
ipcMain.handle("config:get", () => readJson("config.json", { serverUrl: "" })); // "" = the build's default server
ipcMain.handle("config:set", (_e, cfg: { serverUrl: string }) => {
  const u = new URL(cfg.serverUrl);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Server URL must be http(s)");
  fs.writeFileSync(userFile("config.json"), JSON.stringify({ serverUrl: u.origin }));
});

if (!app.requestSingleInstanceLock()) app.quit();
app.whenReady().then(() => {
  registerAppProtocol();
  createOverlay();
  const failed = registerHotkeys();
  if (failed.length) win?.webContents.once("did-finish-load", () => win?.webContents.send("hotkeys-failed", failed));
  const update = () => {
    const d = primaryDisplay();
    win?.setBounds({ x: d.x, y: d.y, width: d.width, height: d.height });
    win?.webContents.send("display-changed", d);
  };
  screen.on("display-metrics-changed", update);
  screen.on("display-added", update);
  screen.on("display-removed", update);
});
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
