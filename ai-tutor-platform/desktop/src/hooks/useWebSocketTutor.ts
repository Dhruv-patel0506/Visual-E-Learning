// Live tutor connection: authenticates over the socket, streams steps/audio/screen targets into React state,
// reconnects with backoff, and keeps only the active request's events.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScreenTarget, TimelineStep } from "../types/visualSchema";

export interface LocatedTarget extends ScreenTarget {
  dip: { x: number; y: number; width: number; height: number };
}

export interface TutorRun {
  requestId: string;
  question: string;
  stage: string;
  conceptTitle: string;
  steps: TimelineStep[];
  audio: Record<number, string>;
  targets: LocatedTarget[];
  screenSummary: string;
  socraticQuestion: string;
  cacheHit: boolean | null;
  recall: string;
  done: boolean;
  error: string;
  offTopic: string;          // set when a student asks outside the topics their teacher opened
  openTopics: string[];
  costUsd: number | null;
}

const emptyRun = (requestId: string, question: string): TutorRun => ({
  requestId, question, stage: "sending", conceptTitle: "", steps: [], audio: {}, targets: [], screenSummary: "",
  socraticQuestion: "", cacheHit: null, recall: "", done: false, error: "", offTopic: "", openTopics: [], costUsd: null,
});

/** Narration links come server-relative ("/media/..."); resolve them against the connected server. */
function absolute(url: string, wsUrl: string | null): string {
  if (!url || !wsUrl) return url;
  return new URL(url, wsUrl.replace(/^ws/, "http")).href;
}

export function useWebSocketTutor(wsUrl: string | null, token: string | null) {
  const [connected, setConnected] = useState(false);
  const [run, setRun] = useState<TutorRun | null>(null);
  const ws = useRef<WebSocket | null>(null);
  const active = useRef<string>("");

  useEffect(() => {
    if (!wsUrl || !token) return;
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ping = setInterval(() => ws.current?.readyState === WebSocket.OPEN && ws.current.send('{"type":"ping"}'), 25_000);

    const connect = () => {
      const sock = new WebSocket(wsUrl);
      ws.current = sock;
      sock.onopen = () => sock.send(JSON.stringify({ type: "auth", token }));
      sock.onmessage = (e) => {
        const ev = JSON.parse(e.data as string);
        if (ev.type === "ready") { setConnected(true); retry = 0; return; }
        if (ev.type === "pong") return;
        if (ev.request_id && ev.request_id !== active.current) return; // stale request
        if (ev.type === "audio") ev.url = absolute(ev.url, wsUrl);
        setRun((r) => (r ? reduce(r, ev) : r));
      };
      sock.onclose = (e) => {
        setConnected(false);
        if (closed || e.code === 4401) return;
        timer = setTimeout(connect, Math.min(15_000, 500 * 2 ** retry++));
      };
    };
    connect();
    return () => { closed = true; clearInterval(ping); clearTimeout(timer); ws.current?.close(); };
  }, [wsUrl, token]);

  const ask = useCallback((text: string, opts: { courseId?: string | null; screenshotWebpB64?: string;
    screen?: { width: number; height: number; scaleFactor: number } } = {}) => {
    const requestId = crypto.randomUUID();
    active.current = requestId;
    setRun(emptyRun(requestId, text));
    ws.current?.send(JSON.stringify({
      type: "ask", request_id: requestId, text, course_id: opts.courseId ?? null,
      screenshot_webp_b64: opts.screenshotWebpB64 ?? null, screen: opts.screen ?? null,
    }));
    return requestId;
  }, []);

  const cancel = useCallback(() => {
    if (active.current) ws.current?.send(JSON.stringify({ type: "cancel", request_id: active.current }));
    active.current = "";
    setRun(null);
  }, []);

  /** Play a saved timeline (from the asset vault / a course module) without asking the server. */
  const playSaved = useCallback((title: string, steps: TimelineStep[], audioUrls: string[]) => {
    active.current = "";
    const r = emptyRun("saved", title);
    setRun({ ...r, conceptTitle: title, steps, stage: "done", done: true, cacheHit: true,
      audio: Object.fromEntries(audioUrls.map((u, i) => [steps[i]?.index ?? i, absolute(u, wsUrl)]).filter(([, u]) => u)) });
  }, [wsUrl]);

  return { connected, run, ask, cancel, playSaved };
}

function reduce(r: TutorRun, ev: Record<string, any>): TutorRun {
  switch (ev.type) {
    case "status": return { ...r, stage: ev.stage };
    case "locate": return { ...r, targets: ev.targets, screenSummary: ev.summary, stage: "pointing" };
    case "cache_hit": return { ...r, cacheHit: true, conceptTitle: ev.concept_title, stage: "replaying" };
    case "recall": return { ...r, recall: ev.message };
    case "plan": return { ...r, conceptTitle: ev.concept_title, socraticQuestion: ev.socratic_question, stage: "drawing" };
    case "step": {
      const steps = [...r.steps.filter((s) => s.index !== ev.step.index), ev.step as TimelineStep].sort((a, b) => a.index - b.index);
      return { ...r, steps };
    }
    case "audio": return { ...r, audio: { ...r.audio, [ev.index]: ev.url } };
    case "off_topic": return { ...r, offTopic: ev.message, openTopics: ev.open_topics ?? [], stage: "off_topic" };
    case "done": return { ...r, done: true, stage: r.offTopic ? "off_topic" : "done", cacheHit: ev.cache_hit, costUsd: ev.cost_usd ?? null };
    case "error": return { ...r, done: true, stage: "error", error: ev.message };
    default: return r;
  }
}
