// The teacher's own word bank: topics they know and want to teach, kept on this device. Drag one onto the board (or
// press ▶) and the board draws it — with AI when a provider is available, otherwise as a titled board to talk over.
import { useState } from "react";

const KEY = "lb-wordbank";
const load = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 200) : []; } catch { return []; } };
const save = (v: string[]) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage blocked */ } };
export const DRAG_TYPE = "text/plain";

export function useWordBank() {
  const [words, setWords] = useState<string[]>(load);
  // Functional updates: several adds in one event (comma-separated input) must each see the previous result.
  const update = (f: (v: string[]) => string[]) => setWords((v) => { const next = f(v).slice(0, 200); save(next); return next; });
  return {
    words,
    add: (t: string) => { const w = t.trim().replace(/\s+/g, " ").slice(0, 80); if (w) update((v) => (v.includes(w) ? v : [...v, w])); },
    remove: (t: string) => update((v) => v.filter((w) => w !== t)),
  };
}

export function WordBank({ bank, onUse }: { bank: ReturnType<typeof useWordBank>; onUse(topic: string): void }) {
  const [text, setText] = useState("");
  return (
    <div className="wordbank">
      <form className="row" onSubmit={(e) => { e.preventDefault(); text.split(/[,;\n]/).forEach(bank.add); setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add topics, comma-separated" aria-label="New word bank topics" maxLength={400} />
        <button>Add</button>
      </form>
      {bank.words.length === 0 && <p className="muted small">Your own topics live here. Drag one onto the board to teach it.</p>}
      <ul className="bank">
        {bank.words.map((w) => (
          <li key={w} draggable onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, w); e.dataTransfer.effectAllowed = "copy"; }}>
            <span className="grip" aria-hidden>⋮⋮</span><span className="w">{w}</span>
            <button onClick={() => onUse(w)} title="Put on the board" aria-label={`Teach ${w}`}>▶</button>
            <button onClick={() => bank.remove(w)} title="Remove" aria-label={`Remove ${w}`}>×</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
