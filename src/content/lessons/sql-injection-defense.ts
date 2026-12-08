import type { LessonT } from "../../shared/lessonSchema.js";

const CODE = `import sqlite3
db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE users (email TEXT, pw_hash TEXT)")
db.execute("INSERT INTO users VALUES ('asha@example.com', 'x9f...')")

user_input = "' OR '1'='1"
unsafe = f"SELECT email FROM users WHERE pw_hash = '{user_input}'"
print(unsafe)
print(db.execute(unsafe).fetchall())            # rows returned -> bypass

safe = "SELECT email FROM users WHERE pw_hash = ?"
print(db.execute(safe, (user_input,)).fetchall())  # [] -> input stays data`;

const OUT = `SELECT email FROM users WHERE pw_hash = '' OR '1'='1'
[('asha@example.com',)]
[]`;

export const lesson: LessonT = {
  id: "sql-injection-defense",
  curriculum: "cybersecurity",
  course: "appsec",
  module: "Web vulnerabilities",
  title: "SQL injection and parameterized queries",
  level: "foundation",
  minutes: 50,
  objectives: [
    "Explain why string-built SQL lets input become code",
    "Demonstrate an authentication bypass in a sandboxed database",
    "Fix it with parameterized queries and explain why that works",
    "Layer defenses: least privilege, allow-lists, ORMs, WAFs and monitoring",
  ],
  prerequisites: ["SELECT, WHERE and ORDER BY", "Hashing vs encryption"],
  market: {
    then: {
      period: "1998–2017",
      headline: "Injection topped the OWASP Top 10",
      detail: "SQL injection was publicly described in 1998. It drove major breaches such as Heartland Payment Systems (2008, card data for well over 100 million cards) and TalkTalk (2015). Injection was #1 in the OWASP Top 10 in 2010, 2013 and 2017.",
    },
    now: {
      period: "2021–today",
      headline: "Rarer in new code, still devastating in old code",
      detail: "Frameworks and ORMs made parameterization the default, and OWASP 2021 moved Injection to #3 (A03:2021). But the 2023 MOVEit Transfer zero-day (CVE-2023-34362) was a SQL injection, mass-exploited by the Cl0p group against thousands of organizations.",
    },
    why_it_matters: "One string-concatenated query in a legacy endpoint can expose an entire database. Recognizing and fixing it is a baseline skill for every developer, not just security teams.",
    sources: [
      { label: "OWASP Top 10 (2017, 2021 editions)", as_of: "2021" },
      { label: "CISA advisory AA23-158A on MOVEit / CVE-2023-34362", as_of: "June 2023" },
      { label: "Lab verified in an in-memory SQLite database", as_of: "this lesson" },
    ],
  },
  segments: [
    {
      kind: "hook",
      title: "A file-transfer tool, one query, thousands of victims",
      story: "In May–June 2023, attackers sent crafted input to the web interface of MOVEit Transfer, a file-transfer product used by governments, banks and universities. A SQL injection flaw let them reach the database and steal files. A single class of bug, well understood for 25 years, did the damage.",
      stats: [
        { value: "1998", label: "SQL injection first publicly described" },
        { value: "#1 → #3", label: "OWASP rank, 2017 → 2021" },
        { value: "2023", label: "MOVEit mass exploitation (CVE-2023-34362)" },
      ],
      narration: ["In 2023, one SQL injection in a file-transfer product hit thousands of organizations.", "Today you'll see exactly how it works in a safe lab, and the one-line habit that prevents it."],
    },
    {
      kind: "concept",
      title: "Why it happens",
      visual: "split",
      points: [
        { head: "Code and data in one string", body: "When you paste user input into a SQL string, the database can't tell where your query ends and their text begins." },
        { head: "Quotes change meaning", body: "A single quote ends the string literal; anything after it is parsed as SQL: OR, UNION, comments (--)." },
        { head: "Parameters separate them", body: "With placeholders (? or $1), the query is parsed first, and input is sent separately as a value, so it can never become code." },
        { head: "Defense in depth", body: "Least-privilege DB accounts, allow-lists for identifiers (table/column names can't be parameterized), and logging of failed queries." },
      ],
      narration: ["The root cause is simple: code and data share one string.", "Parameters keep them in separate channels, so input stays data no matter what it contains."],
    },
    {
      kind: "code",
      title: "Lab: bypass, then fix",
      language: "python",
      code: CODE,
      walkthrough: [
        { lines: [2, 4], explain: "A throwaway in-memory database: safe to attack. Real systems store password hashes (bcrypt/Argon2), never plain passwords, and never compare them in SQL like this. The comparison here only isolates the injection mechanics." },
        { lines: [6], explain: "The attacker's input: a quote to close the string, then OR '1'='1, which is always true." },
        { lines: [7, 9], explain: "f-string concatenation produces WHERE pw_hash = '' OR '1'='1', so every row matches and the 'login' succeeds." },
        { lines: [11, 12], explain: "With a ? placeholder, SQLite compiles the query first and binds the input as a literal value. No row has that exact hash, so the result is empty." },
      ],
      output: OUT,
      verified: true,
      narration: ["Here's the attack string: a quote, then OR one equals one.", "Concatenated, it rewrites the query and returns a user.", "Parameterized, the same input is just a strange string, and returns nothing."],
    },
    {
      kind: "system",
      title: "Defense in depth around a login",
      nodes: [
        { id: "atk", label: "Attacker input", role: "actor", x: 6, y: 50 },
        { id: "waf", label: "WAF / rate limit", role: "external", x: 24, y: 50 },
        { id: "api", label: "Login API (validation)", role: "service", x: 45, y: 50 },
        { id: "orm", label: "Parameterized query / ORM", role: "process", x: 66, y: 30 },
        { id: "db", label: "DB (least-privilege user)", role: "store", x: 88, y: 50 },
        { id: "log", label: "Logs & alerts", role: "queue", x: 66, y: 78 },
      ],
      edges: [
        { from: "atk", to: "waf" }, { from: "waf", to: "api" }, { from: "api", to: "orm", label: "values bound" }, { from: "orm", to: "db" }, { from: "api", to: "log", label: "failed attempts" },
      ],
      steps: [
        { focus: ["atk", "waf"], explain: "A WAF and rate limiting slow down automated probing, but they are a filter, not a fix." },
        { focus: ["api", "orm"], explain: "The real fix: every query uses bound parameters. Validate types and allow-list identifiers." },
        { focus: ["db"], explain: "If something slips through, a least-privilege DB user can't drop tables or read other schemas." },
        { focus: ["log"], explain: "Log and alert on SQL errors and repeated failures, which are often the first sign of probing." },
      ],
      narration: ["No single layer is enough.", "Parameterize every query, give the database user minimal rights, and watch the logs."],
    },
    {
      kind: "recap",
      title: "Your secure-coding rules",
      points: ["Never build SQL with string concatenation or f-strings", "Use placeholders for every value; allow-list table and column names", "Store password hashes with bcrypt or Argon2, never plain text", "Least-privilege DB users limit blast radius", "Practice only on systems you own or are authorized to test"],
      next_up: "Cross-site scripting (XSS)",
      narration: ["Parameterize everything, limit privileges, log failures.", "Next: the same idea in the browser, called cross-site scripting."],
    },
  ],
  terms: [
    { term: "SQL injection (SQLi)", short: "Untrusted input changes the structure of a SQL query.", deep: "Occurs when input is concatenated into SQL text. Variants: in-band (results returned directly, e.g. UNION-based), error-based, and blind (boolean or time-based inference when nothing is shown).", example: "' OR '1'='1 turns a password check into an always-true condition.", misconception: "Escaping quotes by hand is not a reliable fix; encodings and edge cases break it. Use parameters." },
    { term: "Parameterized query (prepared statement)", short: "SQL with placeholders whose values are bound separately.", deep: "The database parses and plans the query before seeing the values, so values are always treated as literals. Placeholders vary by driver: ? (SQLite, MySQL), $1 (Postgres), :name (Oracle, SQLAlchemy).", example: "db.execute('SELECT * FROM users WHERE email = ?', (email,))" },
    { term: "Least privilege", short: "Give each account only the access it needs.", deep: "The web app's DB user shouldn't own the schema, drop tables or read unrelated databases. If an injection happens, the damage is limited to what that user can do.", example: "A read-only reporting user can't run DELETE even if it's injected." },
    { term: "Blind SQL injection", short: "Inferring data when the app shows no query results or errors.", deep: "Attackers ask yes/no questions (boolean-based) or make the DB sleep when a condition is true (time-based), extracting data bit by bit. It's slow but automatable.", example: "A response that takes 5 s only when the first letter of a secret is 'a'." },
    { term: "WAF (Web Application Firewall)", short: "A filter in front of web apps that blocks known attack patterns.", deep: "Useful as a temporary shield and for virtual patching, but bypassable with encodings and obfuscation. It complements secure code and doesn't replace it.", example: "Blocking requests containing UNION SELECT while the code fix ships." },
    { term: "CVE", short: "A public ID for a specific known vulnerability.", deep: "Common Vulnerabilities and Exposures IDs (CVE-YEAR-NUMBER) let vendors, scanners and defenders refer to the same flaw. Severity is often scored with CVSS.", example: "CVE-2023-34362: the MOVEit Transfer SQL injection." },
  ],
  api: [],
  practice: [
    { type: "mcq", id: "q1", prompt: "Which is the correct fix for SQL injection?", options: ["Escape single quotes with a regex", "Use a WAF", "Use parameterized queries", "Hide database error messages"], answer: 2, explain: "Parameters separate code from data. The others are partial mitigations at best." },
    { type: "predict", id: "q2", prompt: "With input \"' OR '1'='1\", what does the parameterized query in the lab return?", code: "db.execute(\"SELECT email FROM users WHERE pw_hash = ?\", (user_input,)).fetchall()", answer: "[]", explain: "The input is bound as a literal string; no stored hash equals it." },
    { type: "short", id: "q3", prompt: "A report endpoint lets users choose the sort column (?sort=price). Why can't you parameterize it, and how do you make it safe?", model_answer: "Placeholders bind values, not identifiers like column names. Map user input against an allow-list of known columns (e.g. {'price':'price','date':'created_at'}) and reject anything else.", rubric: ["Identifiers can't be bound", "Allow-list mapping"] },
    { type: "task", id: "q4", prompt: "Rewrite this safely: cur.execute(\"SELECT * FROM orders WHERE user_id = \" + uid + \" AND status = '\" + status + \"'\")", hints: ["Two placeholders", "Pass a tuple of values"], solution: "cur.execute(\"SELECT * FROM orders WHERE user_id = ? AND status = ?\", (uid, status))" },
  ],
};
