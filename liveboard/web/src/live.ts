import type { Notes, NotesStatus } from "../../shared/notes.ts";
// Live connection to a session: WebSocket with automatic reconnect and resync; students fall back to HTTP polling
// if WebSockets keep failing (strict school networks/proxies).
import { useCallback, useEffect, useRef, useState } from "react";
import { applyOps, emptyScene, type SceneState } from "../../shared/scene.ts";
import type { Op } from "../../shared/schema.ts";
import type { Overlay } from "../../shared/overlay.ts";
import type { Stroke } from "../../shared/ink.ts";
import type { Scene } from "../../shared/sketch.ts";
import type { Model3D } from "../../shared/model3d.ts";

export interface SessionInfo { id: string; subject: string; status: "live" | "ended"; createdAt: number; endsAt: number; endedAt: number; students: number }
export interface Status { ai: "idle" | "thinking" | "unavailable"; note: string; capturing: boolean; students: number; aiCalls: number; endsAt: number }
export interface Summary { id: string; subject: string; minutes: number; lessonSummary: string; visuals: { at: number; topic: string; source: string }[];
  aiCalls: number; reason?: string; finalScene: SceneState; transcript?: string[]; quizzes?: { question: string; answered: number; correct: number }[];
  startedAt?: number; notes?: Notes; notesStatus?: NotesStatus; notesError?: string }
export interface SceneEvent { ops: Op[]; seq: number }
export interface Poll { id: string; question: string; options: string[] }
export interface Lab { id: string; starter: string }
export interface LabStats { runs: number; errors: number; matched: number }
export interface Reveal { id: string; answer: number; why: string; counts: number[]; total: number }
/** A random id this tab uses for quiz votes, so reconnecting doesn't count twice. Anonymous: never tied to a name. */
function voterId(): string {
  const make = () => crypto.randomUUID();
  try { const v = sessionStorage.getItem("lb-voter") ?? make(); sessionStorage.setItem("lb-voter", v); return v; } catch { return make(); }
}
type Conn = "connecting" | "live" | "reconnecting" | "polling" | "closed";

export function useLive(sessionId: string, role: "teacher" | "student", teacherKey?: string) {
  const [conn, setConn] = useState<Conn>("connecting");
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [scene, setScene] = useState<SceneState>(emptyScene());
  const [event, setEvent] = useState<SceneEvent>({ ops: [], seq: 0 });  // what to animate for the latest change
  const [status, setStatus] = useState<Status | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [poll, setPoll] = useState<Poll | null>(null);
  const [tally, setTally] = useState<{ counts: number[]; total: number } | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [lab, setLab] = useState<Lab | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [ink, setInk] = useState<Stroke[]>([]);
  const [model3d, setModel3d] = useState<Model3D | null>(null);  // the 3D engine's model beside the drawing, if shown
  const [explain, setExplain] = useState<{ scene: Scene; step: number } | null>(null); // the Live Explainer drawing, if shown
  const [labStats, setLabStats] = useState<Record<string, LabStats>>({});
  const ws = useRef<WebSocket | null>(null);
  const sceneRef = useRef<SceneState>(emptyScene());
  const seq = useRef(0);

  const show = (s: SceneState, ops: Op[]) => { sceneRef.current = s; setScene(s); setEvent({ ops, seq: ++seq.current }); };
  const note = (t: string) => setNotes((n) => [...n.slice(-4), t]);

  const send = useCallback((m: object) => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m)); }, []);

  useEffect(() => {
    let closed = false, failures = 0, timer: ReturnType<typeof setTimeout> | undefined, poll: ReturnType<typeof setInterval> | undefined;
    const proto = location.protocol === "https:" ? "wss" : "ws";

    const startPolling = () => {
      setConn("polling");
      const tick = async () => {
        try {
          const r = await fetch(`/api/sessions/${sessionId}/scene`);
          if (r.status === 404) { setConn("closed"); setError("This session doesn't exist or has closed."); clearInterval(poll); return; }
          const d = await r.json() as { session: SessionInfo; scene: SceneState; quiz: { poll: Poll; reveal: Reveal | null } | null; lab: Lab | null;
            overlay: Overlay | null; ink: Stroke[]; explain: { scene: Scene; step: number } | null; model3d: Model3D | null };
          setOverlay(d.overlay); setInk(d.ink); setExplain(d.explain); setModel3d((m) => (JSON.stringify(m) === JSON.stringify(d.model3d) ? m : d.model3d));
          setLab((l) => (l?.id === d.lab?.id ? l : d.lab));
          setPoll((p) => (p?.id === d.quiz?.poll.id ? p : d.quiz?.poll ?? null));
          setReveal(d.quiz?.reveal ?? null);
          setInfo(d.session);
          if (d.scene.version !== sceneRef.current.version) show(d.scene, []);
          if (d.session.status === "ended") clearInterval(poll);
        } catch { /* keep trying */ }
      };
      void tick(); poll = setInterval(tick, 3000);
    };

    const connect = () => {
      const sock = new WebSocket(`${proto}://${location.host}/ws?session=${encodeURIComponent(sessionId)}`);
      ws.current = sock;
      sock.onopen = () => sock.send(JSON.stringify({ t: "join", role, key: teacherKey }));
      sock.onmessage = (e) => {
        const m = JSON.parse(e.data as string);
        switch (m.t) {
          case "hello": failures = 0; setConn("live"); setError(""); setInfo(m.session); show(m.scene, []); break;
          case "snapshot": show(m.scene, []); break;
          case "scene": {
            const cur = sceneRef.current;
            if (m.version !== cur.version + 1) { send({ t: "sync" }); break; } // missed something: get the full board
            const next = applyOps(cur, m.ops).state;
            show({ ...next, version: m.version, topic: m.topic, caption: m.caption, a11y: m.a11y }, m.ops);
            break;
          }
          case "status": setStatus(m); setInfo((i) => (i ? { ...i, students: m.students, endsAt: m.endsAt } : i)); break;
          case "transcript": setLines((l) => [...l.slice(-30), m.text]); break;
          case "trigger": if (m.decision !== "plan") note(`${m.decision === "hold" ? "Waiting" : "No drawing"}: ${m.reason}`); break;
          case "note": note(m.text); break;
          case "warn": note(m.text); break;
          case "error": note(m.text); break;
          case "poll": setPoll(m.poll); setTally(null); setReveal(null); break;
          case "tally": setTally({ counts: m.counts, total: m.total }); break;
          case "reveal": setReveal(m); break;
          case "lab": setLab(m.lab); break;
          case "overlay": setOverlay(m.overlay); break;
          case "explain": setExplain(m.scene ? { scene: m.scene, step: m.step } : null); setModel3d(null); break;
          case "model3d": setModel3d(m.model); break;
          case "explain_step": setExplain((x) => (x ? { ...x, step: m.step } : x)); break;
          case "ink": setInk((k) => (k.some((s) => s.id === m.stroke.id) ? k : [...k, m.stroke])); break;
          case "ink_all": setInk(m.strokes); break;
          case "ink_erase": { const gone = new Set<string>(m.ids); setInk((k) => k.filter((s) => !gone.has(s.id))); break; }
          case "labstats": setLabStats((s) => ({ ...s, [m.id]: { runs: m.runs, errors: m.errors, matched: m.matched } })); break;
          case "ended": setSummary(m.summary); setInfo((i) => (i ? { ...i, status: "ended" } : i)); break;
        }
      };
      sock.onclose = (e) => {
        if (closed) return;
        if (e.code === 4404) { setConn("closed"); setError("This session doesn't exist or has closed."); return; }
        if (e.code === 4403) { setConn("closed"); setError("This teacher link is not valid for this session."); return; }
        failures++;
        if (role === "student" && failures >= 4) { startPolling(); return; }
        setConn("reconnecting");
        timer = setTimeout(connect, Math.min(15000, 500 * 2 ** failures));
      };
    };
    connect();
    const keepAlive = setInterval(() => send({ t: "ping" }), 20000);
    return () => { closed = true; clearTimeout(timer); clearInterval(poll); clearInterval(keepAlive); ws.current?.close(); };
  }, [sessionId, role, teacherKey, send]);

  const voter = useRef("");
  const vote = useCallback((id: string, choice: number) => {
    voter.current ||= voterId();
    const m = { id, choice, voter: voter.current };
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: "vote", ...m }));
    else void fetch(`/api/sessions/${sessionId}/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(m) }).catch(() => {});
  }, [sessionId]);

  return { conn, info, scene, event, status, lines, notes, summary, error, send, vote, poll, tally, reveal, lab, labStats, overlay, ink, setInk, explain, model3d };
}
