// LiveBoard Buddy: a student shares their screen (any window, tab or the whole screen; Chrome or Edge on Windows and
// Mac), asks by voice or typing, and the buddy answers aloud, flies to the thing to look at, draws on the screen, and
// can put a live 3D model over it. Nothing is installed; the AI runs on the school's LiveBoard server.
import { useEffect, useRef, useState } from "react";
import type { BuddyAnswer, Mark } from "../../../shared/buddy.ts";
import type { Model3D } from "../../../shared/model3d.ts";
import { api } from "../api.ts";
import { Model3DView } from "../Model3DView.tsx";
import { browserSpeechSupported, startBrowserSpeech, type Capture } from "../speech.ts";

const MAX_W = 1600; // screenshots are scaled down to this width: enough to read, small enough to send fast
type Size = { w: number; h: number };
interface Turn { q: string; a: BuddyAnswer }
const hush = () => { if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); };

/** The LiveBoard desktop app (desktop/preload.cjs), when this page runs inside it: the page then covers the whole
 *  screen, transparent, and draws over every app; screenshots come from the app instead of browser screen sharing. */
interface Desktop { platform: string; capture(): Promise<{ b64: string; size: Size } | null>; interactive(on: boolean): void; settings(): void; quit(): void; onFocus(cb: () => void): void }
const desk = (window as { liveboardDesktop?: Desktop }).liveboardDesktop;

/** One frame of the shared screen as a JPEG (base64, no prefix) and its pixel size. */
function grab(v: HTMLVideoElement): { b64: string; size: Size } | null {
  if (!v.videoWidth) return null;
  const k = Math.min(1, MAX_W / v.videoWidth), w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d")!.drawImage(v, 0, 0, w, h);
  return { b64: c.toDataURL("image/jpeg", 0.75).split(",")[1], size: { w, h } };
}

/** Where the shown video sits inside its box (object-fit: contain), to place HTML over screenshot pixels. */
function useFit(box: React.RefObject<HTMLElement | null>, size: Size | null) {
  const [rect, setRect] = useState({ cw: 0, ch: 0 });
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setRect({ cw: el.clientWidth, ch: el.clientHeight })); ro.observe(el);
    return () => ro.disconnect();
  }, [box]);
  if (!size || !rect.cw) return null;
  const k = Math.min(rect.cw / size.w, rect.ch / size.h);
  return { k, ox: (rect.cw - size.w * k) / 2, oy: (rect.ch - size.h * k) / 2 };
}

/** The buddy's pointer: flies along a curved arc to its target, turning to face where it goes (eased, 0.6-1.4 s). */
function Pointer({ to, size }: { to: { x: number; y: number; label: string } | null; size: Size }) {
  const [pos, setPos] = useState({ x: size.w * 0.92, y: size.h * 0.9, rot: -35, s: 1 });
  const at = useRef(pos); at.current = pos;
  useEffect(() => {
    if (!to) return;
    const p0 = { x: at.current.x, y: at.current.y }, p2 = { x: to.x + 8, y: to.y + 12 }, d = Math.hypot(p2.x - p0.x, p2.y - p0.y);
    const p1 = { x: (p0.x + p2.x) / 2, y: (p0.y + p2.y) / 2 - Math.min(d * 0.2, 80) }, dur = Math.min(1400, Math.max(600, d / 0.8));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setPos({ ...p2, rot: -35, s: 1 }); return; }
    const t0 = performance.now(); let raf = 0;
    const tick = (now: number) => {
      const lin = Math.min(1, (now - t0) / dur), t = lin * lin * (3 - 2 * lin), u = 1 - t;
      const x = u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y = u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y;
      const tx = 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x), ty = 2 * u * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
      setPos(lin < 1 ? { x, y, rot: (Math.atan2(ty, tx) * 180) / Math.PI + 90, s: 1 + Math.sin(lin * Math.PI) * 0.3 } : { ...p2, rot: -35, s: 1 });
      if (lin < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  const u = Math.max(size.w, size.h) / 1600; // the same size on screen whatever the screenshot size
  return <g transform={`translate(${pos.x} ${pos.y}) rotate(${pos.rot}) scale(${pos.s * u})`} className="buddy-pointer">
    <path d="M0 -16 L12 10 L0 4 L-12 10 Z" />
    {to?.label && pos.rot === -35 && <text x={18} y={-14} fontSize={22} transform="rotate(35)" className="buddy-tag">{to.label}</text>}
  </g>;
}

function Marks({ marks, size }: { marks: Mark[]; size: Size }) {
  const u = Math.max(size.w, size.h) / 1600, sw = 4 * u, fs = 22 * u;
  const tag = (x: number, y: number, t: string) => t && <text x={x} y={y} fontSize={fs} className="buddy-tag">{t}</text>;
  return <>{marks.map((m, i) => {
    switch (m.kind) {
      case "circle": return <g key={i}><circle cx={m.x} cy={m.y} r={m.r} strokeWidth={sw} className="buddy-ink" pathLength={1} />{tag(m.x + m.r + 6 * u, m.y, m.label)}</g>;
      case "box": return <g key={i}><rect x={m.x} y={m.y} width={m.w} height={m.h} rx={8 * u} strokeWidth={sw} className="buddy-ink" pathLength={1} />{tag(m.x, m.y - 8 * u, m.label)}</g>;
      case "arrow": return <g key={i}><line x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} strokeWidth={sw} className="buddy-ink" markerEnd="url(#buddy-head)" pathLength={1} />{tag((m.x1 + m.x2) / 2, (m.y1 + m.y2) / 2 - 8 * u, m.label)}</g>;
      case "text": return <text key={i} x={m.x} y={m.y} fontSize={fs} className="buddy-tag">{m.text}</text>;
      default: return <circle key={i} cx={m.x} cy={m.y} r={18 * u} className="buddy-pulse" />;
    }
  })}</>;
}

export function Buddy({ id }: { id: string }) {
  const video = useRef<HTMLVideoElement>(null), box = useRef<HTMLDivElement>(null), stream = useRef<MediaStream | null>(null), mic = useRef<Capture | null>(null);
  const [sharing, setSharing] = useState(false), [size, setSize] = useState<Size | null>(null), [q, setQ] = useState(""), [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]), [err, setErr] = useState(""), [listening, setListening] = useState(false), [step, setStep] = useState(0);
  const [model, setModel] = useState<{ m: Model3D; x: number; y: number } | null>(null), [modelNote, setModelNote] = useState("");
  const [cleared, setCleared] = useState(false), input = useRef<HTMLInputElement>(null);
  const last = turns.at(-1)?.a, fit = useFit(box, size), onScreen = sharing || !!desk;

  useEffect(() => () => { stream.current?.getTracks().forEach((t) => t.stop()); mic.current?.stop(); hush(); }, []);
  useEffect(() => { // desktop app: a see-through page; the shortcut (Ctrl/Cmd+Shift+Space) jumps to the question box
    if (!desk) return;
    document.documentElement.classList.add("lb-desktop");
    desk.onFocus(() => { desk.interactive(true); input.current?.focus(); });
  }, []);
  /** Over the desktop, only the panel and the 3D model take the mouse; everywhere else clicks reach the apps below. */
  const hover = desk ? { onMouseEnter: () => desk.interactive(true), onMouseLeave: () => desk.interactive(false) } : {};

  const share = async () => {
    setErr("");
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
      stream.current = s; video.current!.srcObject = s; await video.current!.play();
      s.getVideoTracks()[0].addEventListener("ended", () => { setSharing(false); setSize(null); });
      setSharing(true);
    } catch (e) { if ((e as Error).name !== "NotAllowedError") setErr(`Screen sharing failed: ${(e as Error).message}`); }
  };
  const stopShare = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setSharing(false); setSize(null); };

  const say = (text: string) => {
    if (typeof speechSynthesis === "undefined") return;
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.02; speechSynthesis.speak(u);
  };

  const ask = async (question: string) => {
    const text = question.trim(); if (!text || busy) return;
    if (/^(next|continue|go on)\b/i.test(text) && last && step < last.steps.length - 1) { setStep(step + 1); say(last.steps[step + 1]); setQ(""); return; }
    if (/^(repeat|say (it|that) again)\b/i.test(text) && last) { say(last.say); setQ(""); return; }
    setBusy(true); setErr(""); setQ(""); hush();
    const shot = desk ? await desk.capture() : sharing && video.current ? grab(video.current) : null;
    if (desk && !shot) setErr(desk.platform === "darwin" ? "LiveBoard can't see the screen yet: allow it in System Settings → Privacy & Security → Screen Recording, then reopen LiveBoard." : "LiveBoard couldn't take a screenshot; answering without it.");
    try {
      const history = turns.slice(-5).flatMap((t) => [{ role: "user" as const, content: t.q.slice(0, 2000) }, { role: "assistant" as const, content: t.a.say.slice(0, 2000) }]);
      const { answer } = await api<{ answer: BuddyAnswer }>(`/api/sessions/${id}/buddy`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text, images: shot ? [shot.b64] : [], ...(shot ? { size: shot.size } : {}), history }) });
      setSize(shot?.size ?? null); setTurns((t) => [...t.slice(-20), { q: text, a: answer }]); setStep(0); setModel(null); setCleared(false);
      say(answer.say);
      if (answer.model) {
        setModelNote(`Building a 3D model of ${answer.model.topic}…`);
        const at = answer.model;
        api<{ model3d: Model3D }>(`/api/sessions/${id}/buddymodel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: at.topic, question: text }) })
          .then((r) => { setModel({ m: r.model3d, x: at.x, y: at.y }); setModelNote(""); })
          .catch((e) => setModelNote(`3D model: ${(e as Error).message}`));
      } else setModelNote("");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const talk = () => {
    if (listening) { mic.current?.stop(); mic.current = null; setListening(false); return; }
    hush();
    mic.current = startBrowserSpeech(navigator.language || "en-US", {
      onChunk: (t) => { mic.current?.stop(); mic.current = null; setListening(false); void ask(t); },
      onInterim: (t) => setQ(t), onState: (s) => setListening(s === "listening" || s === "restarting"), onError: (m) => setErr(m),
    });
  };

  const point = last?.marks.find((m) => m.kind === "point");
  const modelBox = model && size && fit ? (() => {
    const w = Math.min(520, (box.current?.clientWidth ?? 800) * 0.42), h = w * 0.8;
    const left = Math.min(Math.max(0, fit.ox + model.x * fit.k - w / 2), (box.current?.clientWidth ?? w) - w);
    const top = Math.min(Math.max(0, fit.oy + model.y * fit.k - h / 2), (box.current?.clientHeight ?? h) - h);
    return { left, top, width: w, height: h };
  })() : null;

  const ink = onScreen && size && last && !cleared && <svg className="buddy-ink-layer" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <defs><marker id="buddy-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" className="buddy-head" /></marker></defs>
    <Marks key={turns.length} marks={last.marks} size={size} />
    <Pointer to={point && point.kind === "point" ? point : null} size={size} />
  </svg>;
  const model3d = model && !cleared && <div className={`buddy-model${modelBox ? "" : " center"}`} style={modelBox ?? undefined} {...hover}>
    <Model3DView model={model.m} step={0} overlay /><button className="buddy-close" onClick={() => setModel(null)} aria-label="Close the 3D model">✕</button></div>;
  const talkPanel = <>
    {last && <div className="buddy-answer" aria-live="polite">
      <p>{last.say}</p>
      {last.steps.length > 0 && <ol className="buddy-steps">{last.steps.map((s, i) => <li key={i} className={i === step ? "now" : i < step ? "done" : ""}>{s}</li>)}</ol>}
      {last.steps.length > 0 && step < last.steps.length - 1 && <button onClick={() => { setStep(step + 1); say(last.steps[step + 1]); }}>Next step →</button>}
      <button onClick={() => say(last.say)}>🔊 Again</button>
      {desk && <button onClick={() => { setCleared(true); hush(); }}>Clear the screen</button>}
    </div>}
    {modelNote && <p className="muted small">{modelNote}</p>}
    {err && <p className="error small">{err}</p>}
    <form className="buddy-ask" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
      {!desk && browserSpeechSupported() && <button type="button" className={listening ? "rec" : ""} onClick={talk} aria-pressed={listening}>{listening ? "■ Stop" : "🎤 Talk"}</button>}
      <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={onScreen ? "Ask about your screen… (\"why is this red?\", \"where do I click?\")" : "Ask anything…"} aria-label="Your question" maxLength={2000} />
      <button className="primary" disabled={busy || !q.trim()}>{busy ? "Looking…" : "Ask"}</button>
      {sharing && <button type="button" onClick={stopShare}>Stop sharing</button>}
    </form>
  </>;

  if (desk) return ( // the desktop app: full screen, see-through, a small panel in the corner
    <main className="buddy-desktop" ref={box}>
      {ink}{model3d}
      <section className="buddy-panel" {...hover}>
        <header><strong>🖥 LiveBoard Buddy</strong><span className="grow" />
          <button onClick={() => desk.settings()} title="Server and class" aria-label="Settings">⚙</button>
          <button onClick={() => desk.quit()} title="Quit LiveBoard" aria-label="Quit">✕</button></header>
        {talkPanel}
      </section>
    </main>
  );

  return (
    <main className="buddy-page">
      <header className="buddy-head">
        <h1>🖥 LiveBoard Buddy</h1>
        <p className="muted small">Class <code>{id}</code> · share a window or your screen, then ask about anything on it. Your screen is sent to the class AI only when you ask, and never stored.</p>
      </header>
      <div className="buddy-stage" ref={box}>
        <video ref={video} muted playsInline hidden={!sharing} onLoadedMetadata={() => setErr("")} />
        {!sharing && <div className="buddy-empty">
          <p>Share the window you are working in (your code editor, a spreadsheet, a slide), or your whole screen.</p>
          <button className="primary" onClick={() => void share()}>Share my screen</button>
          <p className="muted small">Works in Chrome and Edge on Windows and Mac. No screen? Just ask below.</p>
        </div>}
        {ink}{model3d}
      </div>
      <section className="buddy-talk">{talkPanel}</section>
    </main>
  );
}
