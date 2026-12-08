import type { CatalogCourse, CatalogModule, Curriculum } from "../shared/lessonSchema.js";

/**
 * The catalog. Paced for depth, not speed: NumPy alone is a 6-week course, one function
 * family per lesson. Lessons marked in AUTHORED ship fully written; every other lesson is
 * generated on demand by the Claude orchestrator using that curriculum's expert skill.
 */
const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60);

function mod(prefix: string, title: string, lessons: (string | [string, string])[]): CatalogModule {
  return {
    title,
    lessons: lessons.map((l) =>
      Array.isArray(l) ? { id: l[1], title: l[0], depth: "deep" } : { id: `${prefix}-${slug(l)}`, title: l },
    ),
  };
}

function course(id: string, title: string, blurb: string, weeks: number, modules: CatalogModule[]): CatalogCourse {
  return { id, title, blurb, weeks, modules };
}

export const CURRICULA: Curriculum[] = [
  {
    id: "data-science",
    title: "Data Science",
    tagline: "From arrays to models: every function, every parameter, every default.",
    accent: "#2563eb",
    accent2: "#22d3ee",
    motif: "tensor",
    style: { video: 25, code: 35, templates: 0, three_d: 25, labs: 15 },
    courses: [
      course("numpy", "NumPy in Depth", "Six weeks on the array library under pandas, scikit-learn and PyTorch. One function family per lesson, every parameter and default.", 6, [
        mod("np", "Week 1 · The ndarray", [
          "Why NumPy exists: Python lists vs typed memory",
          ["Creating arrays: array, zeros, full, arange, linspace", "numpy-creating-arrays"],
          "dtypes in depth: int8 to float64, casting and overflow",
          "Shape, ndim, size, itemsize and strides",
          "Copies vs views: when NumPy shares memory",
        ]),
        mod("np", "Week 2 · Indexing", [
          "Basic slicing with start:stop:step on every axis",
          "Boolean masks for filtering real datasets",
          "Fancy indexing with integer arrays",
          "np.where, np.nonzero and np.argwhere",
        ]),
        mod("np", "Week 3 · Shape manipulation", [
          "reshape, ravel and flatten: order='C' vs 'F'",
          "transpose, swapaxes and moveaxis",
          "concatenate, stack, vstack, hstack",
          "split, array_split and tile",
        ]),
        mod("np", "Week 4 · Broadcasting & ufuncs", [
          "Broadcasting rules, step by step",
          "Universal functions: out=, where=, casting=",
          "Reductions: sum, mean, std with axis and keepdims",
          "Cumulative ops: cumsum, cumprod, diff",
        ]),
        mod("np", "Week 5 · Linear algebra & random", [
          "dot, matmul (@) and einsum",
          "np.linalg: solve, inv, eig, svd",
          "Random Generator API: default_rng, seeds, distributions",
          "Sorting, searching and unique",
        ]),
        mod("np", "Week 6 · Performance & capstone", [
          "Vectorization patterns that replace loops",
          "Memory layout, contiguity and cache effects",
          "Capstone: linear regression from scratch vs scikit-learn",
        ]),
      ]),
      course("ml-foundations", "Machine Learning Foundations", "Scikit-learn's API next to the from-scratch math, model by model.", 8, [
        mod("ml", "Supervised learning", ["The fit/predict/transform contract", "Linear regression: normal equation vs gradient descent", "Logistic regression and the sigmoid", "Decision trees and impurity"]),
        mod("ml", "Evaluation", ["Train/validation/test splits and leakage", "Precision, recall, F1 and ROC-AUC", "Cross-validation in depth"]),
        mod("ml", "Modern AI", ["Embeddings and vector similarity", "Attention and the transformer block", "LLMs in production: RAG, evals, cost"]),
      ]),
    ],
  },
  {
    id: "data-analytics",
    title: "Data Analytics",
    tagline: "SQL, spreadsheets and dashboards that answer real business questions.",
    accent: "#0891b2",
    accent2: "#a3e635",
    motif: "bars",
    style: { video: 30, code: 30, templates: 15, three_d: 10, labs: 15 },
    courses: [
      course("sql-analytics", "SQL for Analysts", "From SELECT to window functions on realistic retail and SaaS data.", 5, [
        mod("sql", "Querying", ["SELECT, WHERE and ORDER BY", "GROUP BY and HAVING", "Joins: inner, left, anti-joins"]),
        mod("sql", "Advanced SQL", [["Window functions: running totals and rankings", "sql-window-functions"], "CTEs and readable pipelines", "Date math and cohort tables"]),
      ]),
      course("bi-dashboards", "Metrics & Dashboards", "Defining KPIs, then designing dashboards people actually read.", 4, [
        mod("bi", "Metrics", ["North-star metrics and input metrics", "Funnels and conversion analysis", "Retention curves and cohorts"]),
        mod("bi", "Visualization", ["Choosing the right chart", "Dashboard layout and hierarchy", "Storytelling with data for executives"]),
      ]),
    ],
  },
  {
    id: "digital-marketing",
    title: "Digital Marketing",
    tagline: "Campaigns, creatives and unit economics, grounded in how the market works now.",
    accent: "#e11d48",
    accent2: "#f59e0b",
    motif: "funnel",
    style: { video: 35, code: 0, templates: 35, three_d: 5, labs: 25 },
    courses: [
      course("growth-marketing", "Performance & Growth Marketing", "Paid, owned and earned channels measured with real unit economics.", 6, [
        mod("mkt", "Foundations", ["Positioning and the ideal customer profile", "The marketing funnel vs the flywheel", ["Unit economics: CAC, LTV and ROAS", "cac-ltv-roas"]]),
        mod("mkt", "Channels", ["Search ads: auctions, Quality Score, bidding", "Paid social after Apple's ATT", "SEO in the age of AI answers", "Email and lifecycle automation"]),
        mod("mkt", "Measurement", ["Attribution models: last-click to MMM", "A/B testing and statistical power", "Privacy, consent and first-party data"]),
      ]),
      course("content-creative", "Content & Creative Studio", "Ad creatives, landing pages and content systems built from templates.", 4, [
        mod("cc", "Creative", ["Hooks and the first three seconds", "Ad creative templates that convert", "Landing page anatomy"]),
      ]),
    ],
  },
  {
    id: "web-development",
    title: "Web Development",
    tagline: "HTML, CSS and JavaScript the way browsers actually run them.",
    accent: "#7c3aed",
    accent2: "#f472b6",
    motif: "browser",
    style: { video: 25, code: 40, templates: 10, three_d: 15, labs: 10 },
    courses: [
      course("web-foundations", "Modern Web Foundations", "How the browser turns bytes into pixels, and how to write code it loves.", 6, [
        mod("web", "The browser", ["What happens when you type a URL", "The DOM, CSSOM and render tree", "Layout, paint and composite"]),
        mod("web", "CSS", ["The box model in 3D", "Flexbox in depth", "Grid in depth", "Responsive design and container queries"]),
        mod("web", "JavaScript", ["Scope, closures and this", "Promises and async/await", "Modules and bundlers"]),
      ]),
    ],
  },
  {
    id: "nodejs",
    title: "Node.js",
    tagline: "The runtime under the backend: event loop, streams and production APIs.",
    accent: "#16a34a",
    accent2: "#84cc16",
    motif: "hex",
    style: { video: 25, code: 40, templates: 0, three_d: 15, labs: 20 },
    courses: [
      course("node-core", "Node.js Internals & APIs", "Understand the runtime, then build fast, safe HTTP services.", 5, [
        mod("node", "Runtime", [["The event loop: phases, microtasks, nextTick", "node-event-loop"], "libuv and the thread pool", "Streams and backpressure", "Buffers and binary data"]),
        mod("node", "Building APIs", ["HTTP from scratch with node:http", "Express vs Fastify", "Validation, errors and logging", "Authentication with sessions and JWT"]),
      ]),
    ],
  },
  {
    id: "full-stack",
    title: "Full Stack",
    tagline: "Frontend to database to deploy, as one system.",
    accent: "#ea580c",
    accent2: "#facc15",
    motif: "stack",
    style: { video: 25, code: 35, templates: 5, three_d: 15, labs: 20 },
    courses: [
      course("fullstack-systems", "Full-Stack Systems", "Design, build and ship a production app end to end.", 8, [
        mod("fs", "Architecture", ["Anatomy of a request: browser to database and back", "REST vs GraphQL vs RPC", "Caching layers: browser, CDN, Redis"]),
        mod("fs", "Data", ["Relational modeling and normalization", "Indexes and query plans", "Transactions and isolation levels"]),
        mod("fs", "Shipping", ["CI/CD pipelines", "Containers and deployment", "Observability: logs, metrics, traces"]),
      ]),
    ],
  },
  {
    id: "cybersecurity",
    title: "Cybersecurity",
    tagline: "Think like an attacker, build like a defender. Labs run in safe sandboxes.",
    accent: "#0f766e",
    accent2: "#38bdf8",
    motif: "shield",
    style: { video: 30, code: 25, templates: 0, three_d: 20, labs: 25 },
    courses: [
      course("appsec", "Application Security", "The OWASP Top 10, exploited in labs and fixed in code.", 6, [
        mod("sec", "Web vulnerabilities", [["SQL injection and parameterized queries", "sql-injection-defense"], "Cross-site scripting (XSS)", "CSRF and SameSite cookies", "Broken access control"]),
        mod("sec", "Crypto & identity", ["Hashing vs encryption", "Password storage with bcrypt and Argon2", "TLS 1.3 handshake"]),
        mod("sec", "Network & ops", ["Firewalls and network segmentation", "Threat modeling with STRIDE", "Incident response basics"]),
      ]),
    ],
  },
  {
    id: "graphic-design",
    title: "Graphic Design",
    tagline: "Color, type and layout, learned by remixing real templates.",
    accent: "#c026d3",
    accent2: "#fb923c",
    motif: "palette",
    style: { video: 20, code: 0, templates: 45, three_d: 25, labs: 10 },
    courses: [
      course("design-systems", "Visual Design Fundamentals", "The principles behind good design, then templates you can reuse.", 5, [
        mod("gd", "Color", [["Color systems and accessible contrast", "color-contrast-systems"], "Color psychology and brand palettes", "Gradients and lighting"]),
        mod("gd", "Typography", ["Type anatomy and classification", "Type scales and hierarchy", "Pairing typefaces"]),
        mod("gd", "Layout", ["Grids and alignment", "Visual hierarchy and whitespace", "Designing for social formats"]),
      ]),
    ],
  },
];

export function findLesson(id: string) {
  for (const c of CURRICULA)
    for (const co of c.courses)
      for (const m of co.modules)
        for (const l of m.lessons) if (l.id === id) return { curriculum: c, course: co, module: m, lesson: l };
  return null;
}

export const curriculumById = (id: string) => CURRICULA.find((c) => c.id === id);
