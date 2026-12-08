// 3D model, version 1: what the AI returns so the browser's 3D engine (web/src/engine3d.ts) can build any object or
// process on the spot: a jet with a spinning lift fan, a Raspberry Pi with its camera ribbon, data packets moving
// through a network, tokens flowing into a model. Data only: a closed set of shapes, animations and camera shots,
// bounded numbers, plain-text labels. Units: the stage is -10..10 on every axis; whole objects span about 8 units.
// Parsing is lenient where it is safe (bad parts are dropped, unknown keys stripped) and strict where it matters
// (parents must come first, so the part tree can't loop; animations and shots only name real parts).
import { z } from "zod";
import { Label, Id, clamp, COLORS } from "./schema.ts";
import { PALETTE } from "./draw.ts";

const N = (lo: number, hi: number) => z.number().finite().transform((n) => clamp(n, lo, hi));
const V3 = z.tuple([N(-10, 10), N(-10, 10), N(-10, 10)]);
const Size3 = z.tuple([N(0.01, 20), N(0.01, 20), N(0.01, 20)]);
/** A palette name or #rrggbb; always resolved to #rrggbb. */
const Hex = z.union([z.enum(COLORS).transform((c) => PALETTE[c]), z.string().regex(/^#[0-9a-fA-F]{6}$/)]);

export const SHAPES3D = ["box", "rbox", "sphere", "cylinder", "cone", "torus", "capsule", "lathe", "extrude", "tube", "gear", "rotor", "arrow", "label", "particles",
  "grid", "stack", "surface", "colorspace", "panel"] as const; // the last five: teaching primitives (tensors, layers, loss surfaces, colour spaces, code)
export const SURFACES = ["bowl", "saddle", "plane", "ripple", "hill", "valley", "waves"] as const;
export const COLORSPACES = ["rgb", "hsl", "hsv"] as const;
export const SPREADS = ["sphere", "shell", "disc", "ring", "cone", "cloud", "jet"] as const;
const Part = z.object({
  id: Id, parent: Id.optional(),
  shape: z.enum(SHAPES3D),
  label: Label(40).optional(), info: Label(240).optional(),          // name on screen; what this part does (shown on click)
  pos: V3.default([0, 0, 0]), rot: V3.optional(), scale: N(0.05, 10).default(1),
  // shape parameters (each shape reads the ones it needs)
  size: Size3.optional(),                                           // box, rbox
  radius: N(0.01, 10).default(0.5), radius2: N(0, 10).optional(),    // sphere/cylinder/cone/torus/capsule/gear/rotor; cylinder top radius
  height: N(0.01, 20).default(1), tube: N(0.005, 3).default(0.1),     // cylinder/cone/capsule/gear/rotor thickness; torus & tube & arrow thickness
  profile: z.array(z.tuple([N(0, 10), N(-10, 10)])).min(2).max(40).optional(),  // lathe: [radius, y] points, revolved (fuselage, nozzle, bottle)
  outline: z.array(z.tuple([N(-10, 10), N(-10, 10)])).min(3).max(60).optional(), // extrude: [x, y] outline in the XY plane (wing, board, bracket)
  depth: N(0.005, 10).default(0.2),                                   // extrude thickness (along z)
  path: z.array(V3).min(2).max(40).optional(),                        // tube & arrow: points in the parent's space (cable, vein, duct, route)
  teeth: z.number().int().min(6).max(80).default(16),                 // gear
  blades: z.number().int().min(2).max(32).default(6),                 // rotor (fan, propeller, turbine)
  // particles: glowing points (a star's ejecta, a nebula, a galaxy, fire, smoke, spray, electrons, a crowd of tokens)
  count: z.number().int().transform((n) => clamp(n, 10, 4000)).default(600), spread: z.enum(SPREADS).default("sphere"),
  dot: N(0.005, 1).default(0.06), color2: Hex.optional(),            // point size; outer colour (inner -> outer gradient)
  // teaching primitives, each one draw call however many cells or points it has
  dims: z.tuple([z.number().int().min(1).max(16), z.number().int().min(1).max(16), z.number().int().min(1).max(16)]).optional(), // grid: cells on x, y, z (array, matrix, tensor, image, batch)
  cell: N(0.05, 2).default(0.4), gap: N(0, 2).default(0.08),        // grid cell size and gap; stack: gap between layers
  layers: z.number().int().transform((n) => clamp(n, 2, 24)).default(4),                 // stack: slabs of "size" piled on y (network layers, OSI, CSS boxes)
  fn: z.enum(SURFACES).default("bowl"),                               // surface: z = f(x, y) over "size" [width, height, depth]
  space: z.enum(COLORSPACES).default("rgb"),                          // colorspace: points coloured by where they sit in the space
  lines: z.array(Label(64)).min(1).max(16).optional(),                // panel: text or code lines on a slate of "size" [w, h, -]
  color: Hex.default(PALETTE.blue), metal: N(0, 1).default(0.2), rough: N(0, 1).default(0.6),
  opacity: N(0.05, 1).default(1), glow: z.boolean().default(false), wire: z.boolean().default(false),
});
export type Part3D = z.infer<typeof Part>;

export const ANIMS3D = ["spin", "move", "swing", "pulse", "blink", "flow", "expand", "orbit", "roll"] as const;
const Anim = z.object({
  id: Id, part: Id, kind: z.enum(ANIMS3D),
  axis: z.enum(["x", "y", "z"]).default("y"),
  speed: N(-10, 10).default(1),          // spin: turns per second; flow: trips per second
  to: V3.optional(),                     // move: offset it travels to and back (piston, valve, packet); roll: start [x, -, z] on the surface
  angle: N(1, 180).default(30),          // swing: degrees each way (door, flap, nozzle)
  period: N(0.2, 20).default(2),         // move / swing / pulse / blink: seconds per cycle
  count: z.number().int().min(1).max(60).default(12), // flow: particles along the part's path (air, blood, packets, tokens)
  color: Hex.optional(), size: N(0.02, 1).default(0.12),
  from: N(0.01, 1).default(0.1), fade: z.boolean().default(true), // expand: grows from this scale to full, then (fade) vanishes and repeats
});
export type Anim3D = z.infer<typeof Anim>;

const Shot = z.object({
  step: z.number().int().min(0).max(19),
  focus: z.array(Id).max(12).default([]),                     // camera frames these parts (all when empty)
  view: z.enum(["front", "back", "left", "right", "top", "bottom", "iso", "inside"]).default("iso"),
  zoom: N(0.3, 4).default(1),
  show: z.array(Id).max(80).default([]), hide: z.array(Id).max(80).default([]), // parts appear / disappear from this step on
  highlight: z.array(Id).max(12).default([]),                 // glow now
  xray: z.array(Id).max(40).default([]),                      // see-through now, to show what is inside
  explode: N(0, 1).default(0),                                // pull parts apart from the centre (0 = assembled)
  play: z.array(Id).max(24).optional(),                       // animations running now (all when left out)
});
export type Shot3D = z.infer<typeof Shot>;

export const BACKDROPS = ["studio", "space", "dark", "sky"] as const;
export interface Model3D { title: string; parts: Part3D[]; anims: Anim3D[]; shots: Shot3D[]; hidden: string[]; dropped: number; backdrop?: (typeof BACKDROPS)[number] }
export const MAX_MODEL_JSON = 56_000; // one live WebSocket message is at most 64 kB
const SHAPE_NEEDS: Partial<Record<Part3D["shape"], keyof Part3D>> = { lathe: "profile", extrude: "outline", tube: "path", arrow: "path", grid: "dims", panel: "lines" };

const compact = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== "" && x !== null)) : v);

export function parseModel(v: unknown): { model: Model3D } | { error: string } {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return { error: "not an object" };
  const title = Label(80).safeParse(o.title);
  if (!title.success || !title.data) return { error: "missing title" };
  let dropped = 0;
  const parts: Part3D[] = [], ids = new Set<string>();
  for (const raw of (Array.isArray(o.parts) ? o.parts : []).slice(0, 120)) {
    const r = Part.safeParse(compact(raw));
    const need = r.success ? SHAPE_NEEDS[r.data.shape] : undefined;
    // a parent must be listed before its children: the tree can't loop, and the engine builds it in one pass
    if (!r.success || ids.has(r.data.id) || parts.length >= 80 || (r.data.parent && !ids.has(r.data.parent)) || (need && !r.data[need])) { dropped++; continue; }
    ids.add(r.data.id); parts.push(r.data);
  }
  if (parts.length < 2) return { error: "needs 2+ usable parts" };
  const anims: Anim3D[] = [];
  for (const raw of (Array.isArray(o.anims) ? o.anims : []).slice(0, 24)) {
    const r = Anim.safeParse(compact(raw));
    if (!r.success || !ids.has(r.data.part) || anims.some((a) => a.id === r.data.id)) { dropped++; continue; }
    if (r.data.kind === "flow" && !parts.find((p) => p.id === r.data.part)?.path) { dropped++; continue; }
    if (r.data.kind === "roll" && parts.find((p) => p.id === r.data.part)?.shape !== "surface") { dropped++; continue; } // a ball rolls down a surface
    anims.push(r.data);
  }
  const animIds = new Set(anims.map((a) => a.id)), real = (xs: string[]) => xs.filter((x) => ids.has(x));
  const shots: Shot3D[] = [];
  for (const raw of (Array.isArray(o.shots) ? o.shots : []).slice(0, 20)) {
    const r = Shot.safeParse(compact(raw));
    if (!r.success) { dropped++; continue; }
    const s = r.data;
    shots.push({ ...s, focus: real(s.focus), show: real(s.show), hide: real(s.hide), highlight: real(s.highlight), xray: real(s.xray),
      ...(s.play ? { play: s.play.filter((a) => animIds.has(a)) } : {}) });
  }
  shots.sort((a, b) => a.step - b.step);
  // Parts revealed later by a shot start hidden; everything else is visible from the start.
  const hidden = [...new Set(shots.flatMap((s) => s.show))].filter((id) => !shots.some((s) => s.step === 0 && s.show.includes(id)));
  const model: Model3D = { title: title.data, parts, anims, shots, hidden, dropped };
  const backdrop = z.enum(BACKDROPS).safeParse(o.backdrop);
  if (backdrop.success && backdrop.data !== "studio") model.backdrop = backdrop.data;
  while (JSON.stringify(model).length > MAX_MODEL_JSON && model.parts.length > 2) { // keep it within one live message
    const cut = model.parts.pop()!;
    model.anims = model.anims.filter((a) => a.part !== cut.id); model.dropped++;
  }
  return { model };
}

export const MODEL_CATALOGUE = `3D MODEL (stage -10..10 on x, y (up), z (towards the viewer); whole object spans about 8 units)
{"title":"<=80","backdrop":"studio|space|dark|sky","parts":[...<=80],"anims":[...<=24],"shots":[one per narration step]}
part: {"id","parent":id of an EARLIER part (child moves/spins with it),"shape","label":"<=40","info":"what it does <=240",
  "pos":[x,y,z] (relative to parent),"rot":[deg x,y,z],"scale",
  "color":palette name or "#rrggbb","metal":0-1,"rough":0-1,"opacity":0.05-1,"glow":bool,"wire":bool, + shape params:}
  box/rbox(rounded): "size":[w,h,d]          sphere: "radius"          cylinder: "radius","radius2"(top),"height"
  cone: "radius","height"   torus: "radius","tube"   capsule: "radius","height"
  lathe: "profile":[[r,y],...] revolved around y: fuselages, nozzles, engine casings, bottles, lenses, cells
  extrude: "outline":[[x,y],...],"depth": wings, circuit boards, brackets, chips, plates, organs in section
  tube: "path":[[x,y,z],...],"tube": cables, ribbon connectors, veins, ducts, wires, network links
  gear: "radius","teeth","height"   rotor: "radius","blades","height" (fans, propellers, turbines, impellers)
  arrow: "path":[from,to],"tube" (forces, directions)   label: floating text at pos (use "label")
  particles: "count":10-4000,"spread":sphere|shell|disc|ring|cone|cloud|jet,"radius","height","dot":point size,
    "color" (inner),"color2" (outer): glowing matter that is not a solid: stars, explosions, nebulae, galaxies, fire,
    smoke, plasma, sprays, electron clouds, swarms of data or tokens. "glow":true on hot things makes them bloom.
anim: {"id","part","kind":spin|move|swing|pulse|blink|flow,"axis":"x|y|z","speed","to":[x,y,z] (move offset),
  "angle" (swing),"period","count","color","size","from","fade"}  flow = particles running along a tube/arrow path (air,
  fuel, blood, electrons, data packets, tokens). expand = grows from "from" to full size over "period" then fades and
  repeats (explosions, shockwaves, ripples, growth). orbit = goes round its parent's centre on "axis" (planets,
  moons, electrons, satellites).
TEACHING PRIMITIVES (one draw call each; prefer them for data, maths, AI, design and computing topics):
  grid: "dims":[nx,ny,nz] (1-16 each),"cell","gap","color"->"color2" gradient: arrays, matrices, tensors, images as
    pixels, batches, embeddings, QKV blocks. A 1-D array is [n,1,1]; a matrix [cols,rows,1].
  stack: "layers":2-24,"size":[w,h,d] of one layer,"gap": neural-network layers, OSI layers, CSS box model, memory.
  surface: "fn":bowl|saddle|plane|ripple|hill|valley|waves,"size":[width,height,depth],"color"->"color2" by height,
    "wire":bool: loss landscapes, best-fit planes, terrain, fields. Pair it with a "roll" anim for gradient descent.
  colorspace: "space":rgb|hsl|hsv,"radius","count": the colour model as a solid of coloured points.
  panel: "lines":["<=64 chars", ...<=16],"size":[w,h,0.1]: a slate of code or text beside the model (put two panels
    side by side to compare short library code with the from-scratch version).
  roll anim: {"kind":"roll","part":surface id,"to":[x,0,z] start,"period"}: a glowing ball runs downhill by gradient
    descent, leaving a trail, and starts again.
shot: {"step":narration step index,"focus":[ids],"view":front|back|left|right|top|bottom|iso|inside,"zoom":0.3-4,
  "show":[ids appearing now],"hide":[ids],"highlight":[ids],"xray":[ids made see-through],"explode":0-1,"play":[anim ids]}`;
