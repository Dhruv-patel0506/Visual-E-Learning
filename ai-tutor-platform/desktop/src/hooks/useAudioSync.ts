// Drives the lesson clock: plays each step's MP3 (or a silent timer from duration_ms when no audio arrived),
// exposes the current step and elapsed ms so drawings and 3D animations reveal in sync with the voice.
import { useCallback, useEffect, useRef, useState } from "react";
import type { TimelineStep } from "../types/visualSchema";

const AUDIO_GRACE_MS = 1500; // wait this long for a step's audio before falling back to the silent timer

export function useAudioSync(steps: TimelineStep[], audio: Record<number, string>, resetKey: string) {
  const [current, setCurrent] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(true);
  const el = useRef<HTMLAudioElement | null>(null);
  const started = useRef<number>(performance.now());
  const usingAudio = useRef(false);

  useEffect(() => { setCurrent(0); setElapsed(0); setPlaying(true); started.current = performance.now(); }, [resetKey]);

  const step = steps[current];
  const url = step ? audio[step.index] : undefined;

  useEffect(() => { // start this step's audio when its URL is known
    el.current?.pause();
    usingAudio.current = false;
    started.current = performance.now();
    setElapsed(0);
    if (!step || !url) return;
    const a = new Audio(url);
    el.current = a;
    usingAudio.current = true;
    a.onended = () => setCurrent((c) => (c < steps.length - 1 ? c + 1 : c));
    if (playing) a.play().catch(() => { usingAudio.current = false; });
    return () => { a.pause(); };
  }, [current, url, resetKey]); // eslint: `playing`/`steps` intentionally excluded; play/pause handle playing

  useEffect(() => { // single animation clock
    let raf = 0;
    const tick = () => {
      if (!playing || !step) { raf = requestAnimationFrame(tick); return; }
      if (usingAudio.current && el.current) {
        setElapsed(el.current.currentTime * 1000);
      } else {
        const t = performance.now() - started.current;
        setElapsed(t);
        if (!url && t >= Math.max(step.duration_ms ?? 6000, AUDIO_GRACE_MS) && current < steps.length - 1) setCurrent(current + 1);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, step, url, current, steps.length]);

  const play = useCallback(() => { setPlaying(true); void el.current?.play().catch(() => undefined); }, []);
  const pause = useCallback(() => { setPlaying(false); el.current?.pause(); }, []);
  const goto = useCallback((i: number) => setCurrent(Math.max(0, Math.min(i, steps.length - 1))), [steps.length]);
  const replay = useCallback(() => { setCurrent(0); setPlaying(true); started.current = performance.now(); }, []);

  return { current, elapsed, playing, play, pause, goto, replay };
}
