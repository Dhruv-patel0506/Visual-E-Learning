// Runs Python for real in a worker (web/src/pyworker.ts) and returns the line-by-line trace. One worker is kept
// between runs (loading Python takes a few seconds the first time); a run that takes too long kills it.
import type { CodeRun } from "../../shared/codewalk.ts";

let worker: Worker | null = null;
export const MAX_STEPS = 400;

export function runPython(code: string, stdin: string, onPhase: (p: string) => void, timeoutMs = 15_000): Promise<CodeRun & { version: string }> {
  worker ??= new Worker(new URL("./pyworker.ts", import.meta.url), { type: "module" });
  const w = worker;
  return new Promise((resolve, reject) => {
    const stop = (e: Error) => { clearTimeout(timer); w.terminate(); if (worker === w) worker = null; reject(e); };
    let timer = setTimeout(() => stop(new Error("Python took too long to load: check the connection and try again.")), 90_000);
    onPhase("Loading Python in your browser (first time only)…");
    w.onerror = (e) => stop(new Error(`Python could not start: ${e.message || "worker error"}`));
    w.onmessage = (ev: MessageEvent<{ phase: string; result?: CodeRun; error?: string; version?: string }>) => {
      const m = ev.data;
      if (m.phase === "running") { onPhase("Running your code…"); clearTimeout(timer); timer = setTimeout(() => stop(new Error(`Stopped after ${timeoutMs / 1000} s: the program may loop forever.`)), timeoutMs); }
      else if (m.phase === "done" && m.result) { clearTimeout(timer); resolve({ ...m.result, version: m.version ?? "" }); }
      else if (m.phase === "failed") { clearTimeout(timer); reject(new Error(m.error ?? "Python failed")); }
    };
    w.postMessage({ code, stdin, maxSteps: MAX_STEPS });
  });
}
