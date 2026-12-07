// LiveBoard desktop: the hosted LiveBoard Buddy page as a transparent, always-on-top layer over the whole screen, on
// Windows and Mac. The buddy draws, points and floats 3D models over any app; only its small panel takes clicks.
// Nothing about the school is built in: the server address and class code are entered on first run (or passed as
// --server=URL --class=CODE) and kept in the app's settings file. All AI runs on the server; no key is ever here.
const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, session, shell } = require("electron");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join, dirname } = require("node:path");

const MAX_W = 1600; // screenshots are scaled to this width before they are sent (same as the web page)
const settingsFile = () => join(app.getPath("userData"), "settings.json");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function load() {
  let s = {};
  try { s = JSON.parse(readFileSync(settingsFile(), "utf8")); } catch { /* first run */ }
  return { server: arg("server") ?? process.env.LIVEBOARD_URL ?? s.server ?? "", classId: arg("class") ?? s.classId ?? "" };
}
/** A server address the app may load: https, or http only on this computer (for testing). */
function cleanServer(raw) {
  try {
    const u = new URL(String(raw).trim());
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    return u.protocol === "https:" || (u.protocol === "http:" && local) ? u.origin : "";
  } catch { return ""; }
}
/** Accepts a class code, or any LiveBoard link that contains one (/s/CODE, /buddy/CODE, /teach/CODE). */
function cleanClass(raw) {
  const t = String(raw).trim(), m = t.match(/\/(?:s|buddy|teach)\/([\w-]{4,40})/);
  return m ? m[1] : /^[\w-]{4,40}$/.test(t) ? t : "";
}

let overlay = null, setup = null;

function openSetup(error = "") {
  if (setup) { setup.focus(); return; }
  setup = new BrowserWindow({ width: 520, height: 470, resizable: false, title: "LiveBoard", autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, "setup-preload.cjs"), contextIsolation: true, sandbox: true } });
  setup.loadFile(join(__dirname, "setup.html"), { query: { ...load(), error } });
  setup.on("closed", () => { setup = null; if (!overlay) app.quit(); });
}

function openOverlay() {
  const { server, classId } = load();
  if (!cleanServer(server) || !cleanClass(classId)) return openSetup();
  const d = screen.getPrimaryDisplay(), b = d.bounds;
  overlay = new BrowserWindow({ ...b, transparent: true, frame: false, hasShadow: false, resizable: false, movable: false,
    alwaysOnTop: true, fullscreenable: false, skipTaskbar: false, title: "LiveBoard", backgroundColor: "#00000000",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  overlay.setAlwaysOnTop(true, "screen-saver");
  if (process.platform === "darwin") overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.setIgnoreMouseEvents(true, { forward: true }); // clicks go to the apps below until the pointer is on the panel
  overlay.setContentProtection(true);                     // the buddy's own drawings never appear in its screenshots
  const origin = cleanServer(server);
  overlay.webContents.on("will-navigate", (e, url) => { if (new URL(url).origin !== origin) { e.preventDefault(); openOutside(url); } });
  overlay.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
  overlay.webContents.on("did-fail-load", (_e, code, desc, _url, mainFrame) => { // wrong address or offline: back to settings
    if (!mainFrame || code === -3) return;
    overlay?.destroy(); overlay = null; openSetup(`Could not open ${origin}: ${desc}`);
  });
  overlay.loadURL(`${origin}/buddy/${encodeURIComponent(cleanClass(classId))}?desktop=1`);
  overlay.on("closed", () => { overlay = null; });
}
const openOutside = (url) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); };

ipcMain.handle("lb:capture", async (e) => {
  if (!overlay || e.sender !== overlay.webContents) return null;
  const d = screen.getPrimaryDisplay(), k = Math.min(1, MAX_W / (d.size.width * d.scaleFactor));
  const w = Math.round(d.size.width * d.scaleFactor * k), h = Math.round(d.size.height * d.scaleFactor * k);
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: w, height: h } });
  const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
  if (!src || src.thumbnail.isEmpty()) return null; // macOS: Screen Recording permission not given yet
  const img = src.thumbnail, size = img.getSize();
  return { b64: img.toJPEG(75).toString("base64"), size: { w: size.width, h: size.height } };
});
ipcMain.on("lb:interactive", (e, on) => { if (overlay && e.sender === overlay.webContents) { overlay.setIgnoreMouseEvents(!on, { forward: true }); if (on) overlay.focus(); } });
ipcMain.on("lb:settings", (e) => { if (overlay && e.sender === overlay.webContents) openSetup(); });
ipcMain.on("lb:quit", (e) => { if (overlay && e.sender === overlay.webContents) app.quit(); });
ipcMain.handle("lb:save", (e, v) => {
  if (!setup || e.sender !== setup.webContents) return "Not allowed.";
  const server = cleanServer(v?.server), classId = cleanClass(v?.classId);
  if (!server) return "Enter the LiveBoard address, starting with https://";
  if (!classId) return "Enter the class code, or paste the class link.";
  mkdirSync(dirname(settingsFile()), { recursive: true });
  writeFileSync(settingsFile(), JSON.stringify({ server, classId }));
  overlay?.destroy(); overlay = null;
  openOverlay(); setup?.destroy();
  return "";
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { overlay?.show(); overlay?.focus(); });
  app.whenReady().then(() => {
    // The page may use the microphone (talking to the buddy) and nothing else.
    session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === "media" && !!overlay && wc === overlay.webContents));
    globalShortcut.register("CommandOrControl+Shift+Space", () => { overlay?.show(); overlay?.webContents.send("lb:focus"); });
    globalShortcut.register("CommandOrControl+Shift+H", () => { if (overlay) overlay.isVisible() ? overlay.hide() : overlay.show(); });
    openOverlay();
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("window-all-closed", () => app.quit());
}
