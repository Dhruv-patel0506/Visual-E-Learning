import type { LessonT } from "../../shared/lessonSchema.js";

const CODE = `import sqlite3
db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE orders (day TEXT, region TEXT, revenue INT)")
db.executemany("INSERT INTO orders VALUES (?,?,?)", [
    ("2026-11-01", "North", 120), ("2026-11-01", "South", 90),
    ("2026-11-02", "North", 150), ("2026-11-02", "South", 60),
    ("2026-11-03", "North", 100), ("2026-11-03", "South", 130),
])
query = """
SELECT day, region, revenue,
       SUM(revenue) OVER (PARTITION BY region ORDER BY day) AS running_total,
       RANK()       OVER (PARTITION BY day ORDER BY revenue DESC) AS rank_that_day
FROM orders
ORDER BY region, day
"""
for row in db.execute(query):
    print(row)`;

const OUT = `('2026-11-01', 'North', 120, 120, 1)
('2026-11-02', 'North', 150, 270, 1)
('2026-11-03', 'North', 100, 370, 2)
('2026-11-01', 'South', 90, 90, 2)
('2026-11-02', 'South', 60, 150, 2)
('2026-11-03', 'South', 130, 280, 1)`;

export const lesson: LessonT = {
  id: "sql-window-functions",
  curriculum: "data-analytics",
  course: "sql-analytics",
  module: "Advanced SQL",
  title: "Window functions: running totals and rankings",
  level: "intermediate",
  minutes: 50,
  objectives: [
    "Explain how a window function differs from GROUP BY: rows are kept, not collapsed",
    "Write PARTITION BY and ORDER BY clauses for running totals and rankings",
    "Choose between ROW_NUMBER, RANK and DENSE_RANK for ties",
    "Know the default window frame and when it surprises you",
  ],
  prerequisites: ["GROUP BY and HAVING", "SELECT, WHERE and ORDER BY"],
  market: {
    then: {
      period: "Before ~2018",
      headline: "Running totals meant self-joins or spreadsheet exports",
      detail: "Window functions became standard SQL in SQL:2003 but reached tools unevenly. MySQL added them only in 8.0 (2018) and SQLite in 3.25 (2018), so many analysts wrote slow self-joins or did the math in Excel.",
    },
    now: {
      period: "Today",
      headline: "A core skill in every analytics stack",
      detail: "Every major warehouse supports window functions: Postgres, BigQuery, Snowflake, Redshift, DuckDB and SQLite. They appear constantly in dbt models and in analyst interviews (top-N per group, running revenue, retention).",
    },
    why_it_matters: "Questions like 'month-to-date revenue', 'top product per region' or 'change vs last week' are window functions. Without them you either lose row-level detail or write slow, fragile joins.",
    sources: [
      { label: "MySQL 8.0 release notes", as_of: "2018" },
      { label: "SQLite 3.25.0 release (window functions)", as_of: "Sept 2018" },
      { label: "Example verified with Python sqlite3", as_of: "this lesson" },
    ],
  },
  segments: [
    {
      kind: "hook",
      title: "The sales director's two questions",
      story: "A regional sales director asks: 'What is each region's revenue so far this month, day by day?' and 'Which region won each day?' GROUP BY gives one row per region and loses the days. Window functions answer both while keeping every order row.",
      stats: [
        { value: "SQL:2003", label: "window functions standardized" },
        { value: "2018", label: "MySQL 8.0 & SQLite 3.25 add them" },
        { value: "6 rows", label: "kept: nothing collapsed" },
      ],
      narration: ["A sales director wants a running total per region and a daily winner.", "GROUP BY would squash the days away.", "Window functions keep every row and add the calculation beside it."],
    },
    {
      kind: "concept",
      title: "Anatomy of OVER( )",
      visual: "layers",
      points: [
        { head: "FUNCTION()", body: "An aggregate (SUM, AVG, COUNT) or a ranking or offset function (RANK, ROW_NUMBER, LAG, LEAD)." },
        { head: "OVER", body: "Turns the function into a window function. Each row gets a value, and no rows are removed." },
        { head: "PARTITION BY", body: "Splits rows into independent groups, like GROUP BY without collapsing. Calculations restart in each partition." },
        { head: "ORDER BY (inside OVER)", body: "Orders rows within each partition. For aggregates this makes the window cumulative: a running total." },
        { head: "Frame (ROWS/RANGE BETWEEN)", body: "Which rows around the current one count. The default with ORDER BY is RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW." },
      ],
      narration: ["Read a window function from left to right.", "The function; OVER; then how to partition, how to order, and which frame of rows to look at.", "Remember the default frame: everything from the start of the partition to the current row."],
    },
    {
      kind: "code",
      title: "Running totals and daily ranks",
      language: "python",
      code: CODE,
      walkthrough: [
        { lines: [3, 8], explain: "Six orders: two regions over three days. The values are small so you can check every result by hand." },
        { lines: [11], explain: "SUM … OVER (PARTITION BY region ORDER BY day): within each region, add revenue from the first day up to the current row. North: 120, 120+150=270, 270+100=370." },
        { lines: [12], explain: "RANK … OVER (PARTITION BY day ORDER BY revenue DESC): within each day, the highest revenue gets 1. On 11-03 South's 130 beats North's 100." },
        { lines: [14], explain: "The final ORDER BY only sorts the output. It is independent of the ORDER BY inside OVER." },
      ],
      output: OUT,
      verified: true,
      narration: ["North's running total goes 120, 270, 370.", "And on the third day South takes rank one with 130.", "Six rows in, six rows out: nothing was collapsed."],
    },
    {
      kind: "compare",
      title: "GROUP BY vs window function",
      left: { label: "GROUP BY region", body: "One row per region. Day-level detail is gone.", code: "SELECT region, SUM(revenue)\nFROM orders GROUP BY region;\n-- North 370 | South 280" },
      right: { label: "SUM(...) OVER (PARTITION BY region)", body: "Every order row stays, and each row also carries its region's total.", code: "SELECT day, region, revenue,\n  SUM(revenue) OVER (PARTITION BY region)\nFROM orders;  -- 6 rows" },
      verdict: "Use GROUP BY for summaries and window functions for comparisons in context: share of total, running sums, ranks and vs-previous.",
      narration: ["Same SUM, different shape.", "GROUP BY summarizes. A window keeps the detail and adds context."],
    },
    {
      kind: "system",
      title: "How the engine evaluates a window",
      nodes: [
        { id: "scan", label: "FROM + WHERE", role: "store", x: 10, y: 50 },
        { id: "group", label: "GROUP BY / HAVING", role: "process", x: 30, y: 50 },
        { id: "part", label: "Partition", role: "process", x: 50, y: 25 },
        { id: "sort", label: "Sort in partition", role: "process", x: 50, y: 75 },
        { id: "win", label: "Compute window", role: "service", x: 70, y: 50 },
        { id: "out", label: "SELECT → ORDER BY", role: "client", x: 90, y: 50 },
      ],
      edges: [
        { from: "scan", to: "group" }, { from: "group", to: "part" }, { from: "part", to: "sort" }, { from: "sort", to: "win" }, { from: "win", to: "out" },
      ],
      steps: [
        { focus: ["scan", "group"], explain: "Rows are filtered and grouped first, so you can't use a window result in WHERE." },
        { focus: ["part", "sort"], explain: "The engine partitions and sorts rows for each distinct OVER() clause." },
        { focus: ["win", "out"], explain: "Window values are attached to rows, then the final ORDER BY sorts the output." },
      ],
      narration: ["Order of evaluation matters.", "Windows are computed after WHERE and GROUP BY, which is why filtering on a rank needs a CTE or subquery."],
    },
    {
      kind: "recap",
      title: "Key takeaways",
      points: ["OVER keeps rows; GROUP BY collapses them", "PARTITION BY restarts the calculation per group", "ORDER BY inside OVER makes aggregates cumulative", "RANK skips after ties, DENSE_RANK doesn't, ROW_NUMBER never ties", "To filter on a window result, wrap the query in a CTE"],
      next_up: "CTEs and readable pipelines",
      narration: ["You can now build running totals and rankings.", "Next: CTEs, so you can filter on them cleanly."],
    },
  ],
  terms: [
    { term: "Window function", short: "A calculation across related rows that keeps every row.", deep: "Defined by OVER(). For each row the engine finds its window (its partition, ordered and framed) and computes a value from it. Unlike GROUP BY, output has the same number of rows as input.", example: "Revenue share: revenue / SUM(revenue) OVER (PARTITION BY day).", misconception: "Window results can't be filtered in the same query's WHERE clause, because WHERE runs before windows are computed." },
    { term: "PARTITION BY", short: "Splits rows into independent groups for the window.", deep: "Works like GROUP BY's grouping but without collapsing. Each partition is processed separately, and ranks and running totals restart at each partition boundary.", example: "PARTITION BY region gives North and South their own running totals." },
    { term: "Window frame", short: "The subset of the partition used for the current row.", deep: "Declared with ROWS or RANGE BETWEEN … AND …. Without ORDER BY the frame is the whole partition. With ORDER BY the default is RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW, which includes peers (ties in the ORDER BY).", example: "7-day moving average: AVG(x) OVER (ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW).", misconception: "With duplicate ORDER BY values, RANGE includes all tied rows, so running totals can 'jump'. Use ROWS if you want strictly row-by-row." },
    { term: "RANK vs DENSE_RANK vs ROW_NUMBER", short: "Three ways to number ordered rows.", deep: "With values 100, 90, 90, 80: RANK gives 1, 2, 2, 4 (skips after the tie); DENSE_RANK gives 1, 2, 2, 3 (no gap); ROW_NUMBER gives 1, 2, 3, 4 (breaks ties arbitrarily unless the ORDER BY is unique).", example: "'Top 3 products per category including ties' → DENSE_RANK() <= 3." },
    { term: "LAG / LEAD", short: "Read a value from a previous or next row.", deep: "LAG(col, n, default) looks n rows back within the ordered partition. It's the standard way to compute day-over-day or month-over-month change.", example: "revenue - LAG(revenue) OVER (PARTITION BY region ORDER BY day) gives the daily change." },
  ],
  api: [],
  practice: [
    { type: "mcq", id: "q1", prompt: "How many rows does SELECT region, SUM(revenue) OVER (PARTITION BY region) FROM orders return for our 6-row table?", options: ["2", "3", "6", "12"], answer: 2, explain: "Window functions never remove rows: 6 in, 6 out." },
    { type: "mcq", id: "q2", prompt: "Scores 100, 90, 90, 80 with DENSE_RANK() OVER (ORDER BY score DESC) give…", options: ["1,2,3,4", "1,2,2,4", "1,2,2,3", "1,1,2,3"], answer: 2, explain: "DENSE_RANK leaves no gap after a tie." },
    { type: "short", id: "q3", prompt: "Why does WHERE rank_that_day = 1 fail in the same SELECT that defines rank_that_day?", model_answer: "WHERE is evaluated before window functions are computed, so the alias doesn't exist yet. Wrap the query in a CTE or subquery and filter outside.", rubric: ["Mentions logical evaluation order", "Proposes a CTE/subquery"] },
    { type: "task", id: "q4", prompt: "Using the orders table, return each row with its day-over-day revenue change per region (NULL on the first day).", hints: ["LAG(revenue) OVER (PARTITION BY region ORDER BY day)", "Subtract it from revenue"], solution: "SELECT day, region, revenue,\n       revenue - LAG(revenue) OVER (PARTITION BY region ORDER BY day) AS change\nFROM orders\nORDER BY region, day;" },
  ],
};
