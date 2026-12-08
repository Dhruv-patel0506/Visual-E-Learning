/**
 * A tiny, safe arithmetic evaluator for calc segments. Formulas come from lessons that may be
 * model-generated, so they are parsed (never eval'd): numbers, input ids, + - * / and parens.
 */
type Tok = { t: "num"; v: number } | { t: "id"; v: string } | { t: "op"; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/()]))/gy;
  let m: RegExpExecArray | null;
  let i = 0;
  while (i < src.length) {
    re.lastIndex = i;
    m = re.exec(src);
    if (!m || m[0].length === 0) {
      if (/^\s*$/.test(src.slice(i))) break;
      throw new Error(`Unexpected '${src.slice(i).trim()[0]}' in formula`);
    }
    if (m[1]) out.push({ t: "num", v: Number(m[1]) });
    else if (m[2]) out.push({ t: "id", v: m[2] });
    else out.push({ t: "op", v: m[3] });
    i = re.lastIndex;
  }
  return out;
}

export function evaluate(formula: string, vars: Record<string, number>): number {
  const toks = lex(formula);
  let p = 0;
  const peek = () => toks[p];
  const take = () => toks[p++];
  function expr(): number {
    let v = term();
    while (peek()?.t === "op" && (peek().v === "+" || peek().v === "-")) v = take().v === "+" ? v + term() : v - term();
    return v;
  }
  function term(): number {
    let v = unary();
    while (peek()?.t === "op" && (peek().v === "*" || peek().v === "/")) v = take().v === "*" ? v * unary() : v / unary();
    return v;
  }
  function unary(): number {
    if (peek()?.t === "op" && peek().v === "-") {
      take();
      return -unary();
    }
    return atom();
  }
  function atom(): number {
    const k = take();
    if (!k) throw new Error("Formula ended early");
    if (k.t === "num") return k.v;
    if (k.t === "id") {
      if (!Object.hasOwn(vars, k.v)) throw new Error(`Unknown input '${k.v}'`);
      return vars[k.v];
    }
    if (k.v === "(") {
      const v = expr();
      if (take()?.v !== ")") throw new Error("Missing ')'");
      return v;
    }
    throw new Error(`Unexpected '${k.v}'`);
  }
  const v = expr();
  if (p < toks.length) throw new Error("Extra tokens in formula");
  return v;
}

export function fmt(n: number, digits = 2, unit?: string) {
  if (!Number.isFinite(n)) return "—";
  const s = n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  if (!unit) return s;
  if (unit === "$" || unit === "₹" || unit === "€" || unit === "£") return `${unit}${s}`;
  if (unit === "%" || unit === "×") return `${s}${unit}`;
  return `${s} ${unit}`;
}
