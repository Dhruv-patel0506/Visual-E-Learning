// Scene state and the reducer that applies plan operations to it. Used by the server (authoritative state, sent to
// students who join late or reconnect) and by the browser (to know what changed and animate only that).
import { type Op, SceneObject, STEPPABLE, type ScenePlan } from "./schema.ts";

export const MAX_OBJECTS = 60;

export interface SceneState {
  version: number;
  topic: string;
  caption: string;
  a11y: string;
  objects: SceneObject[]; // draw order = array order, adjusted by `layer`
}
export const emptyScene = (): SceneState => ({ version: 0, topic: "", caption: "", a11y: "", objects: [] });

export interface ApplyResult { state: SceneState; applied: Op[]; rejected: string[] }

/** Applies a plan. "new" starts from an empty board; "none" changes nothing. Bad operations are skipped with a
 *  reason (e.g. updating an id that doesn't exist), never thrown, so one mistake doesn't lose the rest. */
export function applyPlan(prev: SceneState, plan: ScenePlan): ApplyResult {
  if (plan.decision === "none") return { state: prev, applied: [], rejected: [] };
  const ops: Op[] = plan.decision === "new" ? [{ op: "clear" }, ...plan.ops] : plan.ops;
  const r = applyOps(prev, ops);
  r.state.topic = plan.topic || prev.topic;
  const fresh = plan.decision === "new"; // a new board never keeps the old board's caption
  if (plan.caption !== undefined || fresh) r.state.caption = plan.caption ?? "";
  if (plan.a11y !== undefined || fresh) r.state.a11y = plan.a11y ?? "";
  return r;
}

export function applyOps(prev: SceneState, ops: Op[]): ApplyResult {
  let objects = [...prev.objects];
  const applied: Op[] = [], rejected: string[] = [];
  const idx = (id: string) => objects.findIndex((o) => o.id === id);
  for (const op of ops) {
    switch (op.op) {
      case "clear": objects = []; applied.push(op); break;
      case "add": {
        const i = idx(op.object.id);
        if (i >= 0) objects[i] = op.object; // re-adding an id replaces it
        else if (objects.length >= MAX_OBJECTS) { rejected.push(`add ${op.object.id}: board is full (${MAX_OBJECTS} objects)`); break; }
        else objects.push(op.object);
        applied.push(op); break;
      }
      case "update": {
        const i = idx(op.id);
        if (i < 0) { rejected.push(`update ${op.id}: no such object`); break; }
        const { id: _id, type: _type, ...set } = op.set as Record<string, unknown>; // id and type never change
        const next = SceneObject.safeParse({ ...objects[i], ...set });
        if (!next.success) { rejected.push(`update ${op.id}: ${next.error.issues[0]?.message}`); break; }
        objects[i] = next.data; applied.push(op); break;
      }
      case "remove": {
        const i = idx(op.id);
        if (i < 0) { rejected.push(`remove ${op.id}: no such object`); break; }
        objects.splice(i, 1);
        objects = objects.filter((o) => !(o.type === "arrow" && (o.from === op.id || o.to === op.id))); // dangling arrows go too
        applied.push(op); break;
      }
      case "step": {
        const i = idx(op.id), o = objects[i];
        const key = o ? (STEPPABLE as Record<string, string>)[o.type] : undefined;
        if (!o || !key) { rejected.push(`step ${op.id}: not a steppable template`); break; }
        const next = SceneObject.safeParse({ ...o, [key]: op.n });
        if (!next.success) { rejected.push(`step ${op.id}: ${next.error.issues[0]?.message}`); break; }
        objects[i] = next.data; applied.push(op); break;
      }
      case "animate":
        if (idx(op.id) < 0) rejected.push(`animate ${op.id}: no such object`);
        else applied.push(op); // animations don't change state; clients play them
        break;
    }
  }
  objects.sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
  return { state: { ...prev, objects, version: prev.version + 1 }, applied, rejected };
}

/** Compact description of the board for the planner prompt: ids, types and their main words, not coordinates. */
export function describeScene(s: SceneState, max = 1500): string {
  if (!s.objects.length) return "(empty board)";
  const lines = s.objects.map((o) => {
    const r = o as Record<string, unknown>;
    const words = ["title", "text", "label", "center", "expr", "object"].map((k) => r[k]).filter(Boolean)
      .concat(Array.isArray(r.steps) ? [(r.steps as string[]).join(" > ")] : [])
      .concat(Array.isArray(r.chain) ? [(r.chain as string[]).join(" > ")] : [])
      .concat(Array.isArray(r.ideas) ? [(r.ideas as string[]).join(", ")] : [])
      .concat(Array.isArray(r.values) ? [`[${(r.values as number[]).join(",")}] step ${r.step}`] : [])
      .concat(o.type === "arrow" ? [`${JSON.stringify(o.from)} -> ${JSON.stringify(o.to)}`] : []);
    return `- ${o.id} (${o.type}) ${words.join(" | ")}`.slice(0, 160);
  });
  const out = [`topic: ${s.topic || "-"}`, ...lines].join("\n");
  return out.length > max ? out.slice(0, max) + "\n…" : out;
}

/** The current steppable template (last one added), for "next step" voice commands. */
export function steppable(s: SceneState): { id: string; key: string; value: number } | null {
  for (let i = s.objects.length - 1; i >= 0; i--) {
    const o = s.objects[i] as Record<string, unknown>, key = (STEPPABLE as Record<string, string>)[o.type as string];
    if (key) return { id: o.id as string, key, value: Number(o[key] ?? 0) };
  }
  return null;
}
