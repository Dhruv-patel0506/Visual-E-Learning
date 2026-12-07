// Cinematic clips (Veo Fast or Higgsfield, made on the server): asked for in the background as soon as a part is
// known, so the video is ready by the time the teacher has introduced the topic. A topic's clip is made once and then
// reused, so asking again is free. Making one takes minutes, so the working ones are polled.
import { useEffect, useRef, useState } from "react";
import { api } from "./api.ts";

export type ClipState = { status: "none" | "working" } | { status: "ready"; url: string } | { status: "failed"; error: string };
/** Settled: nothing more will happen without the teacher (ready, failed, or switched off). */
export const clipSettled = (c: ClipState | undefined) => c?.status === "ready" || c?.status === "failed";

export function useClips(session: string, teacherKey: string) {
  const [clips, setClips] = useState<Record<string, ClipState>>({}), asked = useRef(new Set<string>());
  const call = (topic: string, method: "GET" | "POST") => api<ClipState>(`/api/sessions/${session}/clip${method === "GET" ? `?topic=${encodeURIComponent(topic)}` : ""}`,
    { method, headers: { "x-teacher-key": teacherKey, ...(method === "POST" ? { "content-type": "application/json" } : {}) }, body: method === "POST" ? JSON.stringify({ topic }) : undefined });
  const put = (topic: string, st: ClipState) => setClips((c) => ({ ...c, [topic]: st }));

  /** Starts the clip for a topic unless it was already asked for (a saved clip comes back at once). */
  const want = (topic: string) => {
    if (asked.current.has(topic)) return;
    asked.current.add(topic); put(topic, { status: "working" });
    call(topic, "GET").then((st) => st.status === "ready" || st.status === "working" ? st : call(topic, "POST"))
      .then((st) => put(topic, st), (e) => put(topic, { status: "failed", error: (e as Error).message }));
  };
  const retry = (topic: string) => { asked.current.delete(topic); want(topic); };

  const working = Object.keys(clips).filter((t) => clips[t].status === "working").join("\n");
  useEffect(() => { // poll the ones being made
    if (!working) return;
    const t = setInterval(() => working.split("\n").forEach((topic) => call(topic, "GET").then((st) => put(topic, st.status === "none" ? { status: "failed", error: "The clip stopped (the server restarted). Try again." } : st), () => {})), 8000);
    return () => clearInterval(t);
  }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  return { clips, want, retry };
}
