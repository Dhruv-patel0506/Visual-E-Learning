import type { LessonT } from "../shared/lessonSchema";

/** localStorage with graceful failure (private mode, sandboxed frames). */
function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage unavailable: app still works, just doesn't remember */
  }
}

export interface Progress {
  [lessonId: string]: { seg: number; done: boolean; at: number; score?: number };
}

export interface FlowNode {
  id: string;
  lessonId: string;
  title: string;
  curriculum: string;
  x: number;
  y: number;
  depth: "overview" | "standard" | "deep";
  minutes: number;
  threeD: "auto" | "always" | "never";
  market: boolean;
  practice: number;
  notes: string;
}
export interface Flow {
  id: string;
  name: string;
  audience: string;
  nodes: FlowNode[];
  edges: { from: string; to: string }[];
  updated: number;
}

export interface Shared {
  lessonId: string;
  className: string;
  due: string;
  link: string;
  assignmentId?: string;
  created: number;
}

export const store = {
  theme: () => read<string>("cc.theme", "studio"),
  setTheme: (t: string) => write("cc.theme", t),
  progress: () => read<Progress>("cc.progress", {}),
  setProgress(id: string, patch: Partial<Progress[string]>) {
    const p = store.progress();
    p[id] = { ...(p[id] ?? { seg: 0, done: false }), ...patch, at: Date.now() };
    write("cc.progress", p);
  },
  notes: (id: string) => read<string>(`cc.notes.${id}`, ""),
  setNotes: (id: string, v: string) => write(`cc.notes.${id}`, v),
  generated: (id: string) => read<LessonT | null>(`cc.lesson.${id}`, null),
  setGenerated: (l: LessonT) => write(`cc.lesson.${l.id}`, l),
  flows: () => read<Flow[]>("cc.flows", []),
  saveFlow(f: Flow) {
    const all = store.flows().filter((x) => x.id !== f.id);
    write("cc.flows", [{ ...f, updated: Date.now() }, ...all]);
  },
  deleteFlow: (id: string) => write("cc.flows", store.flows().filter((x) => x.id !== id)),
  board: (key: string) => read<unknown[]>(`cc.board.${key}`, []),
  setBoard: (key: string, strokes: unknown[]) => write(`cc.board.${key}`, strokes),
  answers: (id: string) => read<Record<string, string>>(`cc.answers.${id}`, {}),
  setAnswers: (id: string, a: Record<string, string>) => write(`cc.answers.${id}`, a),
  shared: () => read<Shared[]>("cc.shared", []),
  addShared: (x: Shared) => write("cc.shared", [x, ...store.shared()].slice(0, 100)),
  voice: () => read<boolean>("cc.voice", false),
  setVoice: (v: boolean) => write("cc.voice", v),
  role: () => read<"teacher" | "student">("cc.role", "teacher"),
  setRole: (r: "teacher" | "student") => write("cc.role", r),
};
