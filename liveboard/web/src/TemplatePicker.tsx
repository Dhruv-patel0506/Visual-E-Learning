// Manual visuals: work with no AI at all. Quick builders take one line of text; examples are full ready-made scenes.
import { useState } from "react";
import photosynthesis from "../../examples/photosynthesis.json" with { type: "json" };
import circuit from "../../examples/circuit.json" with { type: "json" };
import fn from "../../examples/function-graph.json" with { type: "json" };
import sorting from "../../examples/sorting.json" with { type: "json" };
import circulation from "../../examples/circulation.json" with { type: "json" };

const list = (s: string) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const scene = (topic: string, object: object) => ({ decision: "new", topic, ops: [{ op: "add", object: { id: "main", ...object } }] });

const QUICK: { name: string; hint: string; build: (t: string) => object }[] = [
  { name: "Process steps", hint: "Evaporation, Condensation, Precipitation, Collection", build: (t) => scene("Process", { type: "process", steps: list(t).slice(0, 8), current: 0 }) },
  { name: "Concept map", hint: "Energy: kinetic, potential, thermal, chemical", build: (t) => { const [c, rest = ""] = t.split(":"); return scene(c.trim(), { type: "concept_map", center: c.trim(), ideas: list(rest).slice(0, 8) }); } },
  { name: "Timeline", hint: "1776 Declaration, 1789 Constitution, 1791 Bill of Rights", build: (t) => scene("Timeline", { type: "timeline", current: 0,
      events: list(t).slice(0, 8).map((e) => { const [when, ...what] = e.split(" "); return { when, what: what.join(" ") || when }; }) }) },
  { name: "Function graph", hint: "x^2 - 4", build: (t) => scene(`y = ${t}`, { type: "function_graph", expr: t.trim(), xmin: -5, xmax: 5 }) },
  { name: "Bar chart", hint: "Mercury 4879, Venus 12104, Earth 12742", build: (t) => scene("Bar chart", { type: "bar_chart",
      bars: list(t).slice(0, 10).map((b) => { const m = b.match(/^(.*?)\s+(-?[\d.]+)$/); return { label: m ? m[1] : b, value: m ? Number(m[2]) : 0 }; }) }) },
  { name: "Food chain", hint: "Grass, Rabbit, Fox, Eagle", build: (t) => scene("Food chain", { type: "food_chain", chain: list(t).slice(0, 6) }) },
  { name: "Sorting", hint: "5 2 9 1 7 3", build: (t) => scene("Bubble sort", { type: "sorting", values: t.split(/[\s,]+/).filter(Boolean).map(Number).slice(0, 12), algorithm: "bubble", step: 0 }) },
  { name: "Stack", hint: "push 3, push 7, push 1", build: (t) => scene("Stack", { type: "stack_queue", kind: "stack", items: list(t).map((x) => x.replace(/^push\s+/i, "")).slice(0, 8) }) },
];
const EXAMPLES: [string, object][] = [["Photosynthesis", photosynthesis], ["Simple circuit", circuit], ["Graph of a function", fn], ["Sorting (steps)", sorting], ["Blood circulation", circulation]];
const BASIC: [string, object][] = [["Plant cell", scene("Plant cell", { type: "cell", kind: "plant" })], ["Animal cell", scene("Animal cell", { type: "cell", kind: "animal" })],
  ["Wave", scene("Wave", { type: "wave", wavelength: 4, amplitude: 3, label: "wavelength" })]];

export function TemplatePicker({ onPick }: { onPick: (plan: object) => void }) {
  const [kind, setKind] = useState(0);
  const [text, setText] = useState("");
  const q = QUICK[kind];
  return (
    <div className="templates">
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onPick(q.build(text)); }}>
        <select value={kind} onChange={(e) => setKind(Number(e.target.value))} aria-label="Template">{QUICK.map((t, i) => <option key={t.name} value={i}>{t.name}</option>)}</select>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={q.hint} aria-label="Template content" maxLength={400} />
        <button>Draw</button>
      </form>
      <div className="chips">{[...EXAMPLES, ...BASIC].map(([name, plan]) => <button key={name} type="button" onClick={() => onPick(plan)}>{name}</button>)}</div>
    </div>
  );
}
