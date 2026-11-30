// Overlay root. The window is click-through except while the pointer is over a panel or draw mode is on.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Component, type ReactNode } from "react";
import { Api } from "./api";
import AdminDashboard from "./components/AdminDashboard";
import Floating3DViewer from "./components/Floating3DViewer";
import OverlayCanvas2D from "./components/OverlayCanvas2D";
import StudentPanel from "./components/StudentPanel";
import TeacherWorkbench from "./components/TeacherWorkbench";
import TutorHUD, { type Panel } from "./components/TutorHUD";
import Whiteboard from "./components/Whiteboard";
import { useAudioSync } from "./hooks/useAudioSync";
import { useWebSocketTutor } from "./hooks/useWebSocketTutor";
import type { Scene3D } from "./types/visualSchema";

/** Keeps a WebGL failure (old GPU, remote desktop) from taking down the 2D tutor. */
class Only3D extends Component<{ children: ReactNode; resetKey: string }, { failed: string; key: string }> {
  state = { failed: "", key: "" };
  static getDerivedStateFromError(e: unknown) { return { failed: e instanceof Error ? e.message : String(e) }; }
  static getDerivedStateFromProps(p: { resetKey: string }, s: { failed: string; key: string }) {
    return p.resetKey === s.key ? null : { failed: "", key: p.resetKey };
  }
  render() {
    return this.state.failed
      ? <div className="notice panel" style={{ top: "auto", bottom: 160 }}>3D view unavailable on this PC (WebGL): showing 2D only.</div>
      : this.props.children;
  }
}

interface Session { token: string; email: string; role: string }

/** PNG data URL from the main process -> WebP base64 (≈5-10x smaller for the vision model). */
async function toWebpB64(pngDataUrl: string): Promise<string> {
  const img = new Image();
  img.src = pngDataUrl;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext("2d")!.drawImage(img, 0, 0);
  const blob = await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("WebP encode failed"))), "image/webp", 0.85));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function Login({ server, onServer, onLogin }: { server: string; onServer: (s: string) => void;
  onLogin: (s: Session) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [url, setUrl] = useState(server);
  const [err, setErr] = useState("");
  const submit = async () => {
    setErr("");
    try {
      const clean = url.replace(/\/+$/, "");
      if (clean !== server) onServer(clean);
      const r = await new Api(clean).login(email, password);
      onLogin({ token: r.token, email: r.email, role: r.role });
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <form className="login panel"
      onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <b>✦ AI Teaching Assistant</b>
      <label>Server<input value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {err && <div className="err">{err}</div>}
      <button className="btn" disabled={!email || !password}>Sign in</button>
    </form>
  );
}

export default function App() {
  const [server, setServer] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [panel, setPanel] = useState<"" | Panel>("");
  const [drawMode, setDrawMode] = useState(false);
  const [clearToken, setClearToken] = useState(0);
  const [focusToken, setFocusToken] = useState(0);
  const [shown3d, setShown3d] = useState<{ scene: Scene3D; title: string } | null>(null);
  const [courses, setCourses] = useState<{ id: string; title: string }[]>([]);
  const [courseId, setCourseId] = useState("");
  const [notice, setNotice] = useState("");

  const api = useMemo(() => (server ? new Api(server, session?.token ?? null) : null), [server, session]);
  const tutor = useWebSocketTutor(api && session ? api.wsUrl : null, session?.token ?? null);
  const run = tutor.run;
  const sync = useAudioSync(run?.steps ?? [], run?.audio ?? {}, run?.requestId ?? "");

  // Restore config + token; validate the token with /me.
  useEffect(() => {
    void (async () => {
      // The server this build was made for (GitHub variable TUTOR_SERVER_URL), unless the user picked another.
      const serverUrl = (await window.tutor.getConfig()).serverUrl || import.meta.env.VITE_DEFAULT_SERVER || "http://localhost:8000";
      setServer(serverUrl);
      const token = await window.tutor.getToken();
      if (token) {
        try {
          const me = await new Api(serverUrl, token).get<{ email: string; role: string }>("/me");
          setSession({ token, email: me.email, role: me.role });
        } catch { await window.tutor.setToken(null); }
      }
      setReady(true);
    })();
  }, []);

  // Students: only their enrolled courses (and they must pick one). Teachers: every course of the institute.
  const isStudent = session?.role === "student";
  useEffect(() => {
    if (!api || !session || session.role === "admin") return; // platform admins have no institute courses
    api.get<{ id: string; title: string }[]>(isStudent ? "/learn/courses" : "/workbench/courses")
      .then((list) => {
        setCourses(list);
        if (isStudent) setCourseId((cur) => (list.some((c) => c.id === cur) ? cur : list[0]?.id ?? ""));
      })
      .catch(() => setCourses([]));
  }, [api, session, panel, isStudent]);

  // Click-through unless the pointer is over a panel or drawing. With forward:true the OS still sends us
  // mouse-move while click-through, so hit-testing here is enough (and survives panels unmounting).
  const [overPanel, setOverPanel] = useState(false);
  useEffect(() => {
    const onMove = (e: PointerEvent) => setOverPanel(!!(e.target as Element | null)?.closest?.(".panel"));
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);
  useEffect(() => { void window.tutor.setInteractive(drawMode || overPanel); }, [drawMode, overPanel]);

  const ask = useCallback(async (text: string, withScreen: boolean) => {
    if (!withScreen) { tutor.ask(text, { courseId: courseId || undefined }); return; }
    try {
      const [png, d] = await Promise.all([window.tutor.capture(), window.tutor.getDisplay()]);
      tutor.ask(text, { courseId: courseId || undefined, screenshotWebpB64: await toWebpB64(png),
        screen: { width: d.width, height: d.height, scaleFactor: d.scaleFactor } });
    } catch (e) {
      setNotice(`Screen capture failed (${e instanceof Error ? e.message : e}); asking without it.`);
      tutor.ask(text, { courseId: courseId || undefined });
    }
  }, [tutor, courseId]);

  useEffect(() => {
    const off = window.tutor.onHotkey((k) => {
      if (k === "ask") setFocusToken((t) => t + 1);
      if (k === "draw") setDrawMode((d) => !d);
      if (k === "clear") setClearToken((t) => t + 1); // clears ink only; the answer and 3D view stay
    });
    window.tutor.onHotkeysFailed((keys) => setNotice(`Hotkeys taken by another app: ${keys.join(", ")}`));
    return off;
  }, [tutor]);
  useEffect(() => { if (focusToken) void window.tutor.setInteractive(true); }, [focusToken]);

  useEffect(() => { // notices dismiss themselves so they never sit on top of the whiteboard tools for long
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 10_000);
    return () => clearTimeout(t);
  }, [notice]);

  const transcribe = useCallback(async (audio: Blob) => {
    if (!api) return "";
    const form = new FormData();
    form.append("audio", audio, "question.webm");
    try { return (await api.upload<{ text: string }>("/tutor/transcribe", form)).text; }
    catch (e) { setNotice(e instanceof Error ? e.message : String(e)); return ""; }
  }, [api]);

  const signOut = async () => { await window.tutor.setToken(null); tutor.cancel(); setPanel(""); setSession(null); };

  // The 3D view keeps the latest scene up to the current step, and stays (for teaching, annotating, rotating)
  // until closed or replaced by a newer scene, even after the answer ends or the next question has none.
  const scene = (run?.steps ?? []).slice(0, sync.current + 1).reverse().find((s) => s.scene3d)?.scene3d ?? null;
  const title = run?.conceptTitle ?? "";
  useEffect(() => { if (scene) setShown3d({ scene, title }); }, [scene, title]);
  const latest3d = [...(run?.steps ?? [])].reverse().find((s) => s.scene3d)?.scene3d ?? null; // for "◆ 3D" after closing

  if (!ready) return null;
  if (!session || !api) {
    return <Login server={server}
      onServer={(s) => { setServer(s); void window.tutor.setConfig({ serverUrl: s }); }}
      onLogin={(s) => {
        setSession(s);
        window.tutor.setToken(s.token).catch(() => setNotice("This PC has no secure key store, so you'll sign in again next launch."));
      }} />;
  }

  return (
    <>
      <OverlayCanvas2D steps={run?.steps ?? []} current={sync.current} elapsed={sync.elapsed} targets={run?.targets ?? []} />
      {shown3d && <Only3D resetKey={run?.requestId ?? ""}><Floating3DViewer scene={shown3d.scene} elapsed={sync.elapsed}
        title={shown3d.title} onClose={() => setShown3d(null)} /></Only3D>}
      <Whiteboard active={drawMode} clearToken={clearToken} onDone={() => setDrawMode(false)} />
      <TutorHUD connected={tutor.connected} email={session.email} role={session.role} run={run} current={sync.current}
        playing={sync.playing} focusToken={focusToken} courses={courses} courseId={courseId} onCourse={setCourseId}
        onAsk={(t, s) => void ask(t, s)} onTranscribe={transcribe} onCancel={tutor.cancel}
        controls={{ play: sync.play, pause: sync.pause, goto: sync.goto, replay: sync.replay }}
        onOpen={(p) => setPanel((cur) => (cur === p ? "" : p))} onSignOut={() => void signOut()}
        onDraw={() => setDrawMode((d) => !d)}
        onShow3d={latest3d && !shown3d ? () => setShown3d({ scene: latest3d, title: run?.conceptTitle ?? "" }) : undefined} />
      {notice && <div className="notice panel">
        {notice}<button className="icon" onClick={() => { setNotice(""); }} aria-label="Dismiss">✕</button></div>}
      {panel === "workbench" && <TeacherWorkbench api={api} onClose={() => { setPanel(""); }}
        onPlay={(title, steps, audio) => tutor.playSaved(title, steps, audio)} />}
      {panel === "admin" && session.role === "admin" && <AdminDashboard api={api}
        onClose={() => { setPanel(""); }} />}
      {panel === "lessons" && isStudent && <StudentPanel api={api} courseId={courseId} courses={courses}
        onCourse={setCourseId} onClose={() => setPanel("")}
        onPlay={(title, steps, audio) => tutor.playSaved(title, steps, audio)} />}
    </>
  );
}
