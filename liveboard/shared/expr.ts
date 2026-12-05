// A tiny, safe math expression parser for function graphs: numbers, x, + - * / ^, parentheses, a fixed list of
// functions and constants. Model output is parsed here, never evaluated as JavaScript.
const FUNCS: Record<string, (v: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp,
  ln: Math.log, log: Math.log10, floor: Math.floor, ceil: Math.ceil,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

type Node = (x: number) => number;

export function compile(src: string): Node {
  if (src.length > 80) throw new Error("expression too long");
  const s = src.toLowerCase().replace(/\s+/g, "").replace(/^y=/, "").replace(/\*\*/g, "^");
  if (!/^[0-9a-z.+\-*/^()]+$/.test(s)) throw new Error("unsupported characters");
  const tokens = s.match(/\d+\.?\d*|\.\d+|[a-z]+|[+\-*/^()]/g) ?? [];
  // implicit multiplication: 2x, 2(x), x(x+1), )(  ->  insert "*"
  const t: string[] = [];
  for (const tok of tokens) {
    const prev = t[t.length - 1];
    const prevEndsValue = prev !== undefined && (/^[\d.]/.test(prev) || prev === "x" || prev === ")" || prev in CONSTS);
    const startsValue = /^[\d.]/.test(tok) || /^[a-z]/.test(tok) || tok === "(";
    if (prevEndsValue && startsValue && !(prev in FUNCS)) t.push("*");
    t.push(tok);
  }
  let i = 0, depth = 0;
  const peek = () => t[i];
  const take = (want?: string) => {
    const tok = t[i++];
    if (want && tok !== want) throw new Error(`expected ${want}`);
    if (tok === undefined) throw new Error("unexpected end");
    return tok;
  };
  const expr = (): Node => {
    let left = term();
    while (peek() === "+" || peek() === "-") {
      const op = take(), a = left, b = term();
      left = op === "+" ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
    }
    return left;
  };
  const term = (): Node => {
    let left = unary();
    while (peek() === "*" || peek() === "/") {
      const op = take(), a = left, b = unary();
      left = op === "*" ? (x) => a(x) * b(x) : (x) => a(x) / b(x);
    }
    return left;
  };
  // Unary minus binds looser than ^, as in maths: -x^2 = -(x^2), and 2^-1 = 0.5.
  const unary = (): Node => {
    if (peek() === "-") { take(); const v = unary(); return (x) => -v(x); }
    if (peek() === "+") { take(); return unary(); }
    return power();
  };
  const power = (): Node => {
    const base = atom();
    if (peek() === "^") { take(); const exp = unary(); return (x) => base(x) ** exp(x); }
    return base;
  };
  const atom = (): Node => {
    if (++depth > 40) throw new Error("expression too deep");
    const tok = take();
    if (/^[\d.]/.test(tok)) { const n = Number(tok); if (!Number.isFinite(n)) throw new Error("bad number"); return () => n; }
    if (tok === "x") return (x) => x;
    if (Object.hasOwn(CONSTS, tok)) { const c = CONSTS[tok]; return () => c; }
    if (Object.hasOwn(FUNCS, tok)) { const f = FUNCS[tok]; take("("); const a = expr(); take(")"); return (x) => f(a(x)); }
    if (tok === "(") { const a = expr(); take(")"); return a; }
    throw new Error(`unknown "${tok}"`);
  };
  const fn = expr();
  if (i !== t.length) throw new Error(`unexpected "${t[i]}"`);
  return fn;
}
