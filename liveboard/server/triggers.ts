// Cheap, local decisions about each transcript chunk, so the AI is only called when a visual is likely to help.
// Order: teacher voice commands (handled locally, no AI) -> skip filler/admin/repeats -> trigger on visual cues.
import { keywords } from "./planner.ts";

export type Decision =
  | { action: "command"; command: "clear" | "next" | "prev" | "simplify" }
  | { action: "plan"; reason: string }
  | { action: "hold"; reason: string }   // worth visualising, but too soon after the last AI call: keep buffering
  | { action: "skip"; reason: string };

const COMMANDS: [RegExp, "clear" | "next" | "prev" | "simplify"][] = [
  [/\b(clear|wipe|erase|clean)\s+(the\s+)?(board|screen|canvas|whiteboard)\b/, "clear"],
  [/\b(next|following)\s+step\b|\bgo\s+(on|forward)\s+one\s+step\b/, "next"],
  [/\b(previous|last|back\s+one)\s+step\b|\bstep\s+back\b/, "prev"],
  [/\b(simplify|make\s+(it|this)\s+simpler)\s+(the\s+)?(board|diagram|drawing|visual)\b/, "simplify"],
];
const ADMIN = /\b(attendance|roll call|can you (all )?hear me|is my (mic|audio|screen)|you('re| are) (on )?mute|take a (short )?break|homework is due|any questions so far|good (morning|afternoon|evening) (everyone|class)|let me share my screen)\b/;
const CUES = /\b(imagine|picture this|look at|let'?s (draw|see|visuali[sz]e|plot)|diagram|for example|e\.g\.|consider|suppose|process|steps?|stages?|first(ly)?|then|next|finally|because|therefore|causes?|leads? to|results? in|converts?|turns? into|produces?|flows?|moves?|cycle|consists? of|made (up )?of|structure|parts? of|compared? to|versus|vs\.?|equation|formula|equals|graph|plot|function|slope|curve|axis|increases?|decreases?|proportional|fraction|ratio|percent|probability|angle|triangle|circle|vector|force|velocity|acceleration|gravity|circuit|current|voltage|resist(ance|or)|wave|frequency|cell|nucleus|dna|photosynthesis|heart|blood|lungs?|oxygen|carbon|energy|ecosystem|food chain|algorithm|sort(ing|ed)?|array|list|stack|queue|tree|graph|node|recursion|loop|pointer|timeline|history|century)\b/g;

export interface TriggerState { lastPlanAt: number; lastKeywords: string[]; concepts: string[] }

export function decide(text: string, s: TriggerState, now: number, minIntervalMs: number): Decision {
  const t = text.toLowerCase();
  for (const [re, command] of COMMANDS) if (re.test(t)) return { action: "command", command };
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length < 6) return { action: "skip", reason: "too short" };
  if (ADMIN.test(t) && words.length < 40) return { action: "skip", reason: "classroom admin" };
  const kw = keywords(t);
  const overlap = s.lastKeywords.length ? kw.filter((k) => s.lastKeywords.includes(k)).length / Math.max(kw.length, 1) : 0;
  if (kw.length && overlap >= 0.7) return { action: "skip", reason: "repeats what is on the board" };
  const cues = t.match(CUES)?.length ?? 0;
  const known = new Set(s.concepts.flatMap((c) => keywords(c)));
  const fresh = kw.filter((k) => !known.has(k)).length;
  const score = cues * 2 + Math.min(fresh, 6) * 0.5 + (/[=+*/^]|\d+\s*(%|cm|kg|m\/s|volts?|ohms?)/.test(t) ? 2 : 0);
  if (score < 3) return { action: "skip", reason: `no visual cue (score ${score.toFixed(1)})` };
  if (now - s.lastPlanAt < minIntervalMs) return { action: "hold", reason: "rate limit: waiting before the next AI call" };
  return { action: "plan", reason: `cues ${cues}, new words ${fresh}` };
}
