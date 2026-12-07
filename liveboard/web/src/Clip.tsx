// "🎬 Cinematic clip": a short generated video of the topic (Higgsfield, made on the server). A topic's clip is made once
// and then reused, so asking again is free. Making one takes minutes, so it polls in the background.
import { useEffect, useState } from "react";
import { api } from "./api.ts";

type State = { status: "none" | "working" } | { status: "ready"; url: string } | { status: "failed"; error: string };

export function Clip({ session, teacherKey, topic }: { session: string; teacherKey: string; topic: string }) {
  const [st, setSt] = useState<State | null>(null), [error, setError] = useState("");
  const call = (method: "GET" | "POST") => api<State>(`/api/sessions/${session}/clip${method === "GET" ? `?topic=${encodeURIComponent(topic)}` : ""}`,
    { method, headers: { "x-teacher-key": teacherKey, ...(method === "POST" ? { "content-type": "application/json" } : {}) }, body: method === "POST" ? JSON.stringify({ topic }) : undefined });

  useEffect(() => { setSt(null); setError(""); call("GET").then(setSt, () => {}); }, [topic]); // a saved clip shows at once
  useEffect(() => { // poll while it is being made
    if (st?.status !== "working") return;
    const t = setInterval(() => call("GET").then(setSt, () => {}), 8000);
    return () => clearInterval(t);
  }, [st?.status, topic]);

  if (st?.status === "ready") return <video className="clip" src={st.url} controls loop muted playsInline aria-label={`Cinematic clip: ${topic}`} />;
  return <p className="small">
    <button disabled={st?.status === "working"} onClick={() => { setError(""); call("POST").then(setSt, (e) => setError((e as Error).message)); }}>
      {st?.status === "working" ? "🎬 Making the clip (1–5 min)…" : "🎬 Cinematic clip"}</button>
    {(error || (st?.status === "failed" && st.error)) && <span className="error"> {error || (st as { error: string }).error}</span>}
  </p>;
}
