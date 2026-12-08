import { esc } from "../ui";

/** Small, dependency-free highlighter for the languages lessons use. */
const KW: Record<string, string> = {
  python: "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield print",
  javascript: "const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof of in this null undefined true false",
  sql: "SELECT FROM WHERE GROUP BY ORDER HAVING JOIN LEFT RIGHT INNER OUTER ON AS AND OR NOT IN IS NULL OVER PARTITION ROWS RANGE BETWEEN UNBOUNDED PRECEDING FOLLOWING CURRENT ROW WITH INSERT INTO VALUES CREATE TABLE UPDATE SET DELETE DESC ASC LIMIT SUM COUNT AVG RANK DENSE_RANK ROW_NUMBER LAG LEAD UNION DISTINCT CASE WHEN THEN END",
};
KW.js = KW.ts = KW.typescript = KW.node = KW.javascript;
KW.py = KW.python;

export function highlight(code: string, lang: string): string[] {
  const kws = new Set((KW[lang.toLowerCase()] ?? KW.javascript).split(" "));
  const sqlish = new Set(KW.sql.split(" "));
  const re = /(#[^\n]*|\/\/[^\n]*|--[^\n]*)|("""[\s\S]*?"""|`(?:\\.|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()|([A-Za-z_][A-Za-z0-9_]*)/g;
  const html = code.replace(re, (m, com, str, num, fn, word, off: number, all: string) => {
    if (com) {
      // "--" is only a comment in SQL-looking lines; avoid eating decrements in JS
      if (com.startsWith("--") && !/sql/i.test(lang) && !/^\s*--/.test(all.slice(all.lastIndexOf("\n", off) + 1))) return esc(m);
      if (com.startsWith("#") && !/py/i.test(lang)) return esc(m);
      return `<span class="t-com">${esc(m)}</span>`;
    }
    if (str) {
      // SQL keywords inside python triple-quoted strings get a subtle highlight
      if (str.startsWith('"""')) return `<span class="t-str">${esc(str).replace(/\b([A-Z_]{2,})\b/g, (k) => (sqlish.has(k) ? `<span class="t-sqlkw">${k}</span>` : k))}</span>`;
      return `<span class="t-str">${esc(str)}</span>`;
    }
    if (num) return `<span class="t-num">${m}</span>`;
    if (fn) return kws.has(fn) ? `<span class="t-kw">${fn}</span>` : `<span class="t-fn">${fn}</span>`;
    if (word && (kws.has(word) || (/sql/i.test(lang) && kws.has(word.toUpperCase())))) return `<span class="t-kw">${word}</span>`;
    return esc(m);
  });
  // split into lines without breaking spans across lines
  const lines: string[] = [];
  let open: string[] = [];
  for (const raw of html.split("\n")) {
    const line = open.join("") + raw;
    const tags = raw.match(/<span[^>]*>|<\/span>/g) ?? [];
    for (const t of tags) t === "</span>" ? open.pop() : open.push(t);
    lines.push(line + "</span>".repeat(open.length));
  }
  return lines;
}
