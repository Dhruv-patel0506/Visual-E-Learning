/* Visual E-Learning lesson runtime.
 * Reads the declarative LessonSpec JSON from #lesson-data and renders vetted components.
 * All text goes through textContent / escaped light-markdown; no model output is ever executed. */
(function () {
  "use strict";
  const SPEC = JSON.parse(document.getElementById("lesson-data").textContent);
  const KEY = "vel:" + (SPEC.lesson_id || SPEC.title);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(KEY + ":" + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(KEY + ":" + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  const SVGNS = "http://www.w3.org/2000/svg";

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "html") n.innerHTML = v; // only ever passed output of md()/katex
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return n;
  }
  function svg(tag, attrs, ...kids) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (k === "text") n.textContent = v; else n.setAttribute(k, v);
    kids.flat().forEach((c) => c && n.append(c));
    return n;
  }
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function md(text) {
    const lines = esc(text).split(/\n/);
    let out = "", inList = false;
    for (let ln of lines) {
      ln = ln.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*]+)\*/g, "<i>$1</i>");
      if (/^\s*[-•]\s+/.test(ln)) { if (!inList) { out += "<ul>"; inList = true; } out += "<li>" + ln.replace(/^\s*[-•]\s+/, "") + "</li>"; }
      else { if (inList) { out += "</ul>"; inList = false; } if (ln.trim()) out += "<p>" + ln + "</p>"; }
    }
    return out + (inList ? "</ul>" : "");
  }
  function tex(latex, display = true) {
    const span = el("span");
    if (window.katex) { try { katex.render(latex, span, { throwOnError: false, displayMode: display }); return span; } catch (e) { /* fall through */ } }
    span.textContent = latex; return span;
  }
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600); }
  function confetti() {
    const colors = ["#2a78d6", "#eb6834", "#1baf7a", "#6250d6", "#eda100"];
    for (let i = 0; i < 60; i++) {
      const c = el("div", { class: "confetti" });
      c.style.left = Math.random() * 100 + "vw"; c.style.background = colors[i % 5];
      c.style.animationDuration = 1.6 + Math.random() * 1.8 + "s"; c.style.animationDelay = Math.random() * 0.4 + "s";
      document.body.append(c); setTimeout(() => c.remove(), 4200);
    }
  }
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function plotLayout(extra) {
    return Object.assign({ paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: cssVar("--ink"), family: "Segoe UI, system-ui, sans-serif" },
      margin: { l: 50, r: 20, t: 20, b: 45 }, xaxis: { gridcolor: cssVar("--line") }, yaxis: { gridcolor: cssVar("--line") }, colorway: ["#2a78d6", "#eb6834", "#1baf7a", "#6250d6", "#eda100", "#e34948"] }, extra || {});
  }
  const PLOT_CFG = { responsive: true, displaylogo: false, modeBarButtonsToRemove: ["lasso2d", "select2d"] };
  const ALLOWED_FN = new Set("sin cos tan asin acos atan sinh cosh tanh exp log log10 log2 sqrt abs pow pi e min max floor ceil round sign cbrt mod PI E".split(" "));
  function compileExpr(expr, vars) {
    if (!window.math) throw new Error("math library unavailable");
    const ids = expr.match(/[A-Za-z_][A-Za-z_0-9]*/g) || [];
    for (const id of ids) if (!vars.includes(id) && !ALLOWED_FN.has(id)) throw new Error("Unknown symbol " + id);
    return math.compile(expr);
  }

  /* ------------------------------------------------------------------ components */
  const C = {};
  const head = (b) => (b.title ? el("h2", { text: b.title }) : null);

  C.text = (b) => el("div", {}, head(b), el("div", { class: "card", html: md(b.markdown) }));
  C.callout = (b) => el("div", { class: "callout " + (b.tone || "tip") }, el("b", { text: b.title }), el("div", { html: md(b.text) }));
  C.cards = (b) => el("div", {}, head(b), el("div", { class: "grid g3" },
    b.cards.map((c) => el("div", { class: "mini" }, el("div", { class: "ic", text: c.icon || "💡" }), el("h4", { text: c.title }), el("p", { text: c.text })))));
  C.examples = (b) => el("div", {}, head(b), el("div", { class: "grid g3" },
    b.examples.map((c) => el("div", { class: "mini" }, el("div", { class: "ic", text: c.icon || "🌍" }), el("h4", { text: c.title }), el("p", { text: c.text })))));

  C.steps = (b) => {
    let i = 0, timer = null;
    const pills = b.steps.map((s, k) => el("button", { class: "step-pill", onclick: () => show(k) }, el("span", { class: "n", text: k + 1 }), el("span", { text: s.title })));
    const stage = el("div", { class: "step-stage", "aria-live": "polite" });
    const bar = el("div");
    const prev = el("button", { class: "btn ghost", text: "◀ Back", onclick: () => show(i - 1) });
    const next = el("button", { class: "btn", text: "Next ▶", onclick: () => show(i + 1) });
    const play = el("button", { class: "btn ghost", text: "▶ Play", onclick: () => {
      if (timer) { clearInterval(timer); timer = null; play.textContent = "▶ Play"; return; }
      play.textContent = "⏸ Pause"; timer = setInterval(() => { if (i >= b.steps.length - 1) { clearInterval(timer); timer = null; play.textContent = "▶ Play"; } else show(i + 1); }, 3200);
    } });
    function show(k) {
      i = Math.max(0, Math.min(b.steps.length - 1, k));
      const s = b.steps[i];
      pills.forEach((p, n) => { p.classList.toggle("on", n === i); if (n <= i) p.classList.add("seen"); });
      stage.replaceChildren();
      const body = el("div", { class: "big" });
      if (s.highlight && s.text.toLowerCase().includes(s.highlight.toLowerCase())) {
        const at = s.text.toLowerCase().indexOf(s.highlight.toLowerCase());
        body.append(s.text.slice(0, at), el("mark", { text: s.text.slice(at, at + s.highlight.length) }), s.text.slice(at + s.highlight.length));
      } else body.textContent = s.text;
      stage.append(el("h3", { text: `${i + 1}. ${s.title}` }), body);
      if (s.formula_latex) stage.append(el("div", { class: "formula" }, tex(s.formula_latex)));
      stage.firstChild.animate([{ opacity: 0, transform: "translateX(20px)" }, { opacity: 1, transform: "none" }], { duration: 400, easing: "ease-out" });
      bar.style.width = ((i + 1) / b.steps.length) * 100 + "%";
      prev.disabled = i === 0; next.disabled = i === b.steps.length - 1;
    }
    show(0);
    return el("div", {}, head(b), el("div", { class: "card stepper" }, el("div", { class: "step-list" }, pills),
      el("div", {}, stage, el("div", { class: "step-ctrl" }, prev, play, next, el("div", { class: "bar" }, bar)))));
  };

  function layoutFlow(b) {
    const n = b.nodes.length, W = 900, pos = {};
    if (b.layout === "cycle") {
      const R = Math.min(170, 60 + n * 18), cx = W / 2, cy = R + 50;
      b.nodes.forEach((nd, k) => { const a = -Math.PI / 2 + (2 * Math.PI * k) / n; pos[nd.id] = [cx + R * 1.6 * Math.cos(a), cy + R * Math.sin(a)]; });
      return { pos, H: cy * 2 };
    }
    if (b.layout === "tree") {
      const indeg = {}; b.nodes.forEach((x) => (indeg[x.id] = 0)); b.edges.forEach((e) => indeg[e.target]++);
      const level = {}; const q = b.nodes.filter((x) => !indeg[x.id]).map((x) => x.id); q.forEach((id) => (level[id] = 0));
      if (!q.length && n) { q.push(b.nodes[0].id); level[b.nodes[0].id] = 0; }
      while (q.length) { const id = q.shift(); b.edges.filter((e) => e.source === id).forEach((e) => { if (level[e.target] == null) { level[e.target] = level[id] + 1; q.push(e.target); } }); }
      b.nodes.forEach((x) => { if (level[x.id] == null) level[x.id] = 0; });
      const rows = {}; b.nodes.forEach((x) => (rows[level[x.id]] = rows[level[x.id]] || []).push(x.id));
      Object.entries(rows).forEach(([lv, ids]) => ids.forEach((id, k) => (pos[id] = [((k + 1) * W) / (ids.length + 1), 50 + lv * 110])));
      return { pos, H: 100 + Object.keys(rows).length * 110 };
    }
    const perRow = Math.min(n, 4), gap = W / perRow;
    b.nodes.forEach((nd, k) => { const r = Math.floor(k / perRow), c = k % perRow; const cc = r % 2 ? perRow - 1 - c : c; pos[nd.id] = [gap / 2 + cc * gap, 55 + r * 120]; });
    return { pos, H: 60 + Math.ceil(n / perRow) * 120 };
  }
  function wrapText(t, max = 18) { const w = String(t).split(/\s+/), lines = [""]; w.forEach((x) => { if ((lines[lines.length - 1] + " " + x).trim().length > max) lines.push(x); else lines[lines.length - 1] = (lines[lines.length - 1] + " " + x).trim(); }); return lines.slice(0, 3); }
  C.flow = (b) => {
    const { pos, H } = layoutFlow(b);
    const s = svg("svg", { viewBox: `0 0 900 ${H}`, role: "img", "aria-label": b.title });
    const mid = "ah" + Math.random().toString(36).slice(2, 8);
    s.append(svg("defs", {}, svg("marker", { id: mid, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" }, svg("path", { d: "M0,0L10,5L0,10z", fill: cssVar("--ink-3") || "#888" }))));
    const detail = el("div", { class: "flow-detail", text: "Tap a box to see its explanation." });
    const edges = b.edges.map((e) => {
      const [x1, y1] = pos[e.source], [x2, y2] = pos[e.target]; const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
      const ux = dx / L, uy = dy / L, k = Math.min(Math.abs(ux) > 1e-6 ? 84 / Math.abs(ux) : 1e9, Math.abs(uy) > 1e-6 ? 33 / Math.abs(uy) : 1e9);
      const ox = ux * k, oy = uy * k; const mx = (x1 + x2) / 2 - dy * 0.12, my = (y1 + y2) / 2 + dx * 0.12;
      const g = svg("g", {}, svg("path", { class: "fedge", d: `M${x1 + ox},${y1 + oy} Q${mx},${my} ${x2 - ox},${y2 - oy}`, "marker-end": `url(#${mid})` }));
      if (e.label) g.append(svg("text", { class: "elabel", x: mx, y: my - 4, "text-anchor": "middle", text: e.label }));
      s.append(g); return g.firstChild;
    });
    const nodes = b.nodes.map((nd) => {
      const [x, y] = pos[nd.id]; const lines = wrapText(nd.label);
      const g = svg("g", { class: "fnode", tabindex: "0" }, svg("rect", { x: x - 80, y: y - 28, width: 160, height: 56, rx: 12 }),
        ...lines.map((ln, k) => svg("text", { x, y: y + 5 + (k - (lines.length - 1) / 2) * 15, "text-anchor": "middle", text: ln })));
      const pick = () => { $$(".fnode", s).forEach((z) => z.classList.remove("sel")); g.classList.add("sel"); detail.textContent = nd.detail ? `${nd.label}: ${nd.detail}` : nd.label; };
      g.addEventListener("click", pick); g.addEventListener("keydown", (ev) => ev.key === "Enter" && pick());
      s.append(g); return g;
    });
    const replay = () => { nodes.forEach((g) => g.classList.remove("show")); edges.forEach((p) => p.classList.remove("show"));
      nodes.forEach((g, k) => setTimeout(() => g.classList.add("show"), 250 * k)); edges.forEach((p, k) => setTimeout(() => p.classList.add("show"), 250 * nodes.length + 300 * k)); };
    const wrap = el("div", { class: "card" }, el("div", { class: "svg-wrap" }, s), detail, el("div", { class: "step-ctrl" }, el("button", { class: "btn ghost", text: "↻ Replay animation", onclick: replay })));
    wrap._onShow = replay;
    return el("div", {}, head(b), wrap);
  };

  C.mindmap = (b) => {
    const W = 900, n = b.branches.length || 1, H = 520, cx = W / 2, cy = H / 2;
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": b.title });
    const colors = ["#2a78d6", "#eb6834", "#1baf7a", "#6250d6", "#eda100", "#e34948"];
    b.branches.forEach((br, k) => {
      const a = (2 * Math.PI * k) / n - Math.PI / 2, bx = cx + 250 * Math.cos(a), by = cy + 175 * Math.sin(a), col = colors[k % 6];
      s.append(svg("path", { class: "mm-branch", stroke: col, d: `M${cx},${cy} Q${(cx + bx) / 2},${cy} ${bx},${by}` }));
      (br.children || []).slice(0, 5).forEach((ch, j, arr) => {
        const aa = a + (j - (arr.length - 1) / 2) * 0.34, rr = j % 2 ? 1.12 : 1, x = cx + 360 * rr * Math.cos(aa), y = cy + 228 * rr * Math.sin(aa);
        s.append(svg("line", { x1: bx, y1: by, x2: x, y2: y, stroke: col, "stroke-opacity": ".5" }),
          svg("g", { class: "mm-node" }, svg("text", { x, y, "text-anchor": x < cx ? "end" : "start", text: String(ch).slice(0, 28) })));
      });
      const lines = wrapText(br.label, 16);
      s.append(svg("g", { class: "mm-node" }, svg("rect", { x: bx - 72, y: by - 22, width: 144, height: 44, rx: 22, fill: cssVar("--surface") || "#fff", stroke: col, "stroke-width": 2 }),
        ...lines.slice(0, 2).map((ln, j) => svg("text", { x: bx, y: by + 4 + (j - (Math.min(2, lines.length) - 1) / 2) * 14, "text-anchor": "middle", text: ln }))));
    });
    s.append(svg("circle", { cx, cy, r: 62, fill: "url(#mmg)" }), svg("defs", {}, svg("linearGradient", { id: "mmg" }, svg("stop", { offset: "0", "stop-color": "#2a78d6" }), svg("stop", { offset: "1", "stop-color": "#6250d6" }))));
    wrapText(b.center, 14).slice(0, 3).forEach((ln, j, arr) => s.append(svg("text", { x: cx, y: cy + 5 + (j - (arr.length - 1) / 2) * 16, "text-anchor": "middle", fill: "#fff", "font-weight": "700", "font-size": "14", text: ln })));
    return el("div", {}, head(b), el("div", { class: "card" }, el("div", { class: "svg-wrap" }, s)));
  };

  C.timeline = (b) => el("div", {}, head(b), el("div", { class: "timeline" },
    b.events.map((e) => el("div", { class: "tl-item reveal" }, el("div", { class: "lbl", text: e.label }), el("b", { text: e.title }), e.text ? el("div", { text: e.text }) : null))));
  C.compare = (b) => el("div", {}, head(b), el("div", { class: "tbl-wrap" }, el("table", {},
    el("thead", {}, el("tr", {}, b.columns.map((c) => el("th", { text: c })))),
    el("tbody", {}, b.rows.map((r) => el("tr", {}, r.map((c) => el("td", { text: c }))))))));
  C.formula = (b) => el("div", {}, head(b), el("div", { class: "card" }, el("div", { class: "formula", style: "font-size:1.4rem;overflow-x:auto" }, tex(b.latex)),
    el("div", { html: md(b.explanation) }),
    b.variables && b.variables.length ? el("div", { class: "tbl-wrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "Symbol" }), el("th", { text: "Meaning" }), el("th", { text: "Unit" }))),
      el("tbody", {}, b.variables.map((v) => el("tr", {}, el("td", {}, tex(v.symbol, false)), el("td", { text: v.meaning }), el("td", { text: v.unit || "—" })))))) : null));

  C.lab = (b) => {
    const plot = el("div", { class: "plot" });
    const vals = Object.fromEntries(b.sliders.map((s) => [s.name, s.value]));
    let fn = null, err = null;
    try { fn = compileExpr(b.expression, ["x", ...b.sliders.map((s) => s.name)]); } catch (e) { err = e.message; }
    const exprBox = el("div", { class: "expr" });
    function draw() {
      if (!fn || !window.Plotly) { plot.textContent = err || "Interactive plot needs the plotting library."; return; }
      const xs = [], ys = [], N = 240;
      for (let k = 0; k <= N; k++) { const x = b.x_min + ((b.x_max - b.x_min) * k) / N; let y; try { y = fn.evaluate({ ...vals, x }); } catch (e) { y = null; } xs.push(x); ys.push(Number.isFinite(y) ? y : null); }
      exprBox.textContent = "y = " + b.expression + "   (" + Object.entries(vals).map(([k, v]) => `${k}=${v}`).join(", ") + ")";
      Plotly.react(plot, [{ x: xs, y: ys, mode: "lines", line: { width: 3, shape: "spline" } }], plotLayout({ xaxis: { title: b.x_label, zeroline: true, gridcolor: cssVar("--line") }, yaxis: { title: b.y_label, zeroline: true, gridcolor: cssVar("--line") } }), PLOT_CFG);
    }
    const ctls = b.sliders.map((s) => {
      const v = el("span", { class: "v", text: s.value });
      const inp = el("input", { type: "range", min: s.min, max: s.max, step: s.step, value: s.value, "aria-label": s.label,
        oninput: (ev) => { vals[s.name] = parseFloat(ev.target.value); v.textContent = ev.target.value; draw(); } });
      return el("div", { class: "ctl" }, el("label", {}, el("span", { text: `${s.label} (${s.name})` }), v), inp);
    });
    const box = el("div", { class: "lab" }, el("div", { class: "lab-head" }, el("span", { text: "🎛️ " + b.title }), el("span", { class: "pill", text: "LIVE" })),
      el("div", {}, el("p", { style: "margin-top:0;font-size:.9rem", text: b.instructions }), ctls, b.insight ? el("div", { class: "lab-note" }, el("b", { text: "Notice: " }), b.insight) : null),
      el("div", { style: "min-width:0" }, exprBox, plot));
    box._onShow = draw;
    return box;
  };

  C.chart = (b) => {
    const plot = el("div", { class: "plot" });
    const draw = () => {
      if (!window.Plotly) { plot.textContent = "Chart needs the plotting library."; return; }
      const data = b.series.map((s) => b.kind === "pie" ? { type: "pie", labels: s.x, values: s.y, name: s.name, hole: 0.35 }
        : { type: b.kind === "bar" ? "bar" : "scatter", mode: b.kind === "scatter" ? "markers" : "lines+markers", fill: b.kind === "area" ? "tozeroy" : undefined, x: s.x, y: s.y, name: s.name });
      Plotly.react(plot, data, plotLayout({ xaxis: { title: b.x_label }, yaxis: { title: b.y_label }, barmode: "group" }), PLOT_CFG);
    };
    const wrap = el("div", { class: "card" }, plot, b.caption ? el("div", { class: "lab-note", text: b.caption }) : null);
    wrap._onShow = draw;
    return el("div", {}, head(b), wrap);
  };

  C.plot3d = (b) => {
    const plot = el("div", { class: "plot", style: "min-height:460px" });
    const draw = () => {
      let fn; try { fn = compileExpr(b.expression, ["x", "y"]); } catch (e) { plot.textContent = e.message; return; }
      if (!window.Plotly) { plot.textContent = "3D view needs the plotting library."; return; }
      const N = 45, [x0, x1] = b.x_range, [y0, y1] = b.y_range, xs = [], ys = [], zs = [];
      for (let i = 0; i <= N; i++) xs.push(x0 + ((x1 - x0) * i) / N);
      for (let j = 0; j <= N; j++) ys.push(y0 + ((y1 - y0) * j) / N);
      for (const y of ys) zs.push(xs.map((x) => { try { const z = fn.evaluate({ x, y }); return Number.isFinite(z) ? z : null; } catch (e) { return null; } }));
      Plotly.react(plot, [{ type: "surface", x: xs, y: ys, z: zs, colorscale: "Viridis", showscale: false, contours: { z: { show: true, usecolormap: true, project: { z: true } } } }],
        plotLayout({ margin: { l: 0, r: 0, t: 10, b: 0 }, scene: { camera: { eye: { x: 1.6, y: 1.6, z: 0.9 } } } }), PLOT_CFG);
    };
    const wrap = el("div", { class: "card" }, el("div", { class: "expr", text: "z = " + b.expression + "  — drag to rotate, scroll to zoom" }), plot,
      b.caption ? el("div", { class: "lab-note", text: b.caption }) : null);
    wrap._onShow = draw;
    return el("div", {}, head(b), wrap);
  };

  C.code = (b) => {
    const pre = el("pre", {}, el("code", { text: b.code }));
    const copy = el("button", { class: "copy", text: "Copy", onclick: () => { navigator.clipboard && navigator.clipboard.writeText(b.code).then(() => toast("Copied")); } });
    return el("div", {}, head(b), el("div", { class: "code-wrap" }, copy, pre), b.explanation ? el("div", { class: "lab-note", html: md(b.explanation) }) : null);
  };

  C.flashcards = (b) => el("div", {}, head(b), el("p", { style: "color:var(--ink-2);margin:0", text: "Tap a card to flip it." }), el("div", { class: "grid g3", style: "margin-top:10px" },
    b.cards.map((c) => { const f = el("div", { class: "flash", tabindex: "0", role: "button" }, el("div", { class: "flash-inner" }, el("div", { class: "flash-face flash-front", text: c.front }), el("div", { class: "flash-face flash-back", text: c.back })));
      const flip = () => f.classList.toggle("flip"); f.addEventListener("click", flip); f.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), flip())); return f; })));

  C.quiz = (b, ctx) => {
    let answered = 0, score = 0;
    const scoreEl = el("div", { class: "score" });
    const qs = b.questions.map((q, qi) => {
      const why = el("div", { class: "why" }, el("b", { text: "Why: " }), q.explanation);
      let tries = 0;
      const opts = q.options.map((o, oi) => el("button", { class: "opt", text: o, onclick: (ev) => {
        const btn = ev.currentTarget; tries++;
        if (oi === q.answer_index) {
          btn.classList.add("right"); opts.forEach((x) => (x.disabled = true)); why.classList.add("show");
          answered++; if (tries === 1) score++;
          scoreEl.textContent = `Score: ${score} / ${b.questions.length}`;
          if (answered === b.questions.length) { if (score === b.questions.length) { confetti(); toast("Perfect! Module complete 🎉"); } else toast(`Finished: ${score}/${b.questions.length} first-try. Module complete!`); ctx.complete(); }
        } else { btn.classList.add("wrong"); btn.disabled = true; }
      } }));
      return el("div", { class: "quiz-q" }, el("p", { text: `${qi + 1}. ${q.question}` }), opts, why);
    });
    return el("div", {}, el("h2", { text: "✅ " + (b.title || "Quick check") }), el("div", { class: "card" }, qs, scoreEl));
  };

  C.tabs = (b) => {
    const panels = b.tabs.map((t) => el("div", { class: "tab-panel", html: md(t.text) }));
    const tabs = b.tabs.map((t, i) => el("button", { class: "tab", text: t.label, onclick: () => { tabs.forEach((x, k) => x.classList.toggle("on", k === i)); panels.forEach((x, k) => x.classList.toggle("on", k === i)); } }));
    tabs[0] && tabs[0].classList.add("on"); panels[0] && panels[0].classList.add("on");
    return el("div", {}, head(b), el("div", { class: "card" }, el("div", { class: "tabs" }, tabs), panels));
  };

  C.ordering = (b) => {
    const list = el("ol", { class: "order-list" });
    const shuffled = b.items.map((it) => it).sort(() => Math.random() - 0.5);
    if (shuffled.every((it, k) => it.order === [...b.items].sort((p, q) => p.order - q.order)[k].order) && shuffled.length > 1) shuffled.reverse();
    let dragged = null;
    shuffled.forEach((it) => {
      const li = el("li", { class: "order-item", draggable: "true" }, el("span", { class: "grip", "aria-hidden": "true", text: "⋮⋮" }), el("span", { text: it.text }),
        el("span", { class: "mv" }, el("button", { "aria-label": "Move up", text: "↑", onclick: () => li.previousElementSibling && list.insertBefore(li, li.previousElementSibling) }),
          el("button", { "aria-label": "Move down", text: "↓", onclick: () => li.nextElementSibling && list.insertBefore(li.nextElementSibling, li) })));
      li._order = it.order;
      li.addEventListener("dragstart", () => { dragged = li; li.classList.add("dragging"); });
      li.addEventListener("dragend", () => { li.classList.remove("dragging"); dragged = null; });
      li.addEventListener("dragover", (e) => { e.preventDefault(); if (dragged && dragged !== li) { const r = li.getBoundingClientRect(); list.insertBefore(dragged, e.clientY < r.top + r.height / 2 ? li : li.nextSibling); } });
      list.append(li);
    });
    const check = el("button", { class: "btn", text: "Check order", onclick: () => {
      const items = $$(".order-item", list); const sorted = items.map((x) => x._order).sort((p, q) => p - q); let ok = 0;
      items.forEach((x, k) => { const good = x._order === sorted[k]; x.classList.toggle("ok", good); x.classList.toggle("no", !good); ok += good; });
      if (ok === items.length) { toast("Perfect order! 🎯"); confetti(); } else toast(`${ok} of ${items.length} in the right place — keep going`);
    } });
    return el("div", {}, head(b), el("div", { class: "card" }, el("p", { style: "margin-top:0", text: b.instructions }), list, check));
  };

  C.video = (b) => {
    if (!/^[A-Za-z0-9_-]{11}$/.test(b.video_id)) return el("div");
    const src = `https://www.youtube-nocookie.com/embed/${b.video_id}?rel=0&start=${Math.max(0, b.start_s | 0)}`;
    return el("div", {}, head(b), el("div", { class: "card" },
      el("div", { class: "video-wrap" }, el("iframe", { src, title: b.title, loading: "lazy", allowfullscreen: "true",
        allow: "accelerometer; encrypted-media; gyroscope; picture-in-picture", referrerpolicy: "strict-origin-when-cross-origin" })),
      b.caption ? el("div", { class: "lab-note", text: b.caption }) : null));
  };

  C.match = (b) => {
    let picked = null, solved = 0;
    const rights = b.pairs.map((p, i) => ({ text: p.right, i })).sort(() => Math.random() - 0.5);
    const lefts = b.pairs.map((p, i) => el("button", { class: "opt match-item", text: p.left, onclick: () => {
      if (lefts[i].disabled) return; lefts.forEach((x) => x.classList.remove("picked")); lefts[i].classList.add("picked"); picked = i; } }));
    const rightBtns = rights.map((r) => {
      const btn = el("button", { class: "opt match-item", text: r.text, onclick: () => {
        if (picked === null || btn.disabled) return;
        if (picked === r.i) {
          [btn, lefts[picked]].forEach((x) => { x.classList.remove("picked"); x.classList.add("right"); x.disabled = true; });
          picked = null; solved++;
          if (solved === b.pairs.length) { toast("All matched! 🎯"); confetti(); }
        } else { btn.classList.add("wrong"); setTimeout(() => btn.classList.remove("wrong"), 500); }
      } });
      return btn;
    });
    return el("div", {}, head(b), el("div", { class: "card" }, el("p", { style: "margin-top:0", text: b.instructions }),
      el("div", { class: "match-grid" }, el("div", {}, lefts), el("div", {}, rightBtns))));
  };

  C.fill_blank = (b) => {
    const para = el("p", { class: "fill-text" }), inputs = [];
    b.text.split(/(\[\[[^\]]+\]\])/).forEach((part) => {
      const m = part.match(/^\[\[([^\]]+)\]\]$/);
      if (!m) { para.append(part); return; }
      const answers = m[1].split("|").map((a) => a.trim());
      const inp = el("input", { type: "text", class: "blank", "aria-label": "blank", size: Math.max(4, answers[0].length + 1) });
      inp._answers = answers; inputs.push(inp); para.append(inp);
    });
    const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
    const ok = (inp) => inp._answers.some((a) => {
      const x = parseFloat(inp.value), y = parseFloat(a);
      return Number.isFinite(x) && Number.isFinite(y) && /^[-+.\d\s]+$/.test(inp.value) ? Math.abs(x - y) <= (b.tolerance || 0) : norm(inp.value) === norm(a);
    });
    const why = el("div", { class: "why" }, b.explanation || "");
    const check = el("button", { class: "btn", text: "Check", onclick: () => {
      let good = 0; inputs.forEach((i) => { const g = ok(i); i.classList.toggle("ok", g); i.classList.toggle("no", !g); good += g; });
      if (good === inputs.length) { toast("Correct! ✅"); if (b.explanation) why.classList.add("show"); } else toast(`${good} of ${inputs.length} correct`);
    } });
    const reveal = el("button", { class: "btn ghost", text: "Show answers", onclick: () => { inputs.forEach((i) => { i.value = i._answers[0]; i.classList.add("ok"); }); if (b.explanation) why.classList.add("show"); } });
    return el("div", {}, head(b), el("div", { class: "card" }, para, el("div", { class: "step-ctrl" }, check, reveal), why));
  };

  /* ------------------------------------------------------------------ narration (browser speech, no server cost) */
  function moduleScript(mod) {
    const out = [mod.title, mod.subtitle, ...(mod.objectives || [])];
    for (const b of mod.blocks) {
      if (b.title) out.push(b.title);
      if (b.type === "text") out.push(b.markdown.replace(/[*`#-]/g, ""));
      if (b.type === "callout") out.push(b.text.replace(/[*`]/g, ""));
      if (b.type === "steps") b.steps.forEach((s, i) => out.push(`Step ${i + 1}. ${s.title}. ${s.text}`));
      if (b.type === "cards") b.cards.forEach((c) => out.push(`${c.title}. ${c.text}`));
      if (b.type === "examples") b.examples.forEach((c) => out.push(`${c.title}. ${c.text}`));
      if (b.type === "formula") out.push(b.explanation);
    }
    return out.filter(Boolean);
  }
  let speaking = false;
  function narrate(on) {
    const synth = window.speechSynthesis, btn = $("#narrateBtn");
    if (!synth) { toast("Narration is not supported in this browser"); return; }
    synth.cancel(); speaking = on; btn.replaceChildren(on ? "⏹ " : "🔊 ", el("span", { class: "lbl", text: on ? "Stop" : "Narrate" }));
    if (!on || !SPEC.modules[cur]) return;
    const lang = $("#narrateLang").value, voice = synth.getVoices().find((v) => v.lang.replace("_", "-").startsWith(lang));
    const lines = moduleScript(SPEC.modules[cur]);
    lines.forEach((t, i) => { const u = new SpeechSynthesisUtterance(t); u.lang = lang; if (voice) u.voice = voice; u.rate = 0.98;
      if (i === lines.length - 1) u.onend = () => narrate(false); synth.speak(u); });
  }

  /* ------------------------------------------------------------------ student portal: home link + librarian panel */
  function portalUI(p) {
    const bar = $(".topbar");
    if (p.home_url) bar.insertBefore(el("a", { class: "tb-btn", href: p.home_url, title: "My library", style: "display:grid;place-items:center;text-decoration:none", text: "🏠" }), bar.firstChild.nextSibling);
    if (!p.ask_url) return;
    const log = el("div", { class: "ask-log", "aria-live": "polite" });
    const input = el("input", { type: "text", class: "ask-input", placeholder: "Ask the librarian about this lesson…", maxlength: "1000" });
    const panel = el("aside", { class: "ask-panel", "aria-label": "Ask the librarian" },
      el("div", { class: "ask-head" }, el("b", { text: "💬 Librarian" }), el("button", { class: "tb-btn", text: "✕", "aria-label": "Close", onclick: () => panel.classList.remove("open") })),
      log, el("form", { class: "ask-form", onsubmit: (e) => { e.preventDefault(); send(); } }, input, el("button", { class: "btn", text: "Ask" })));
    document.body.append(panel);
    bar.insertBefore(el("button", { class: "tb-btn", text: "💬 Ask", title: "Ask the librarian", onclick: () => { panel.classList.toggle("open"); input.focus(); } }), $("#themeBtn"));
    async function send() {
      const q = input.value.trim(); if (q.length < 3) return;
      input.value = ""; log.append(el("div", { class: "ask-q", text: q }));
      const a = el("div", { class: "ask-a", text: "Thinking…" }); log.append(a); log.scrollTop = log.scrollHeight;
      try {
        const r = await fetch(p.ask_url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }) });
        const d = await r.json();
        a.replaceChildren();
        if (r.status === 402) { a.append("The librarian is part of the library plan. ", el("a", { href: p.plans_url, text: "See plans →" })); return; }
        if (!r.ok) { a.textContent = (d.error && d.error.message) || "Something went wrong."; return; }
        if (d.answer) a.append(el("div", { text: d.answer }));
        else a.append(el("div", { text: d.mode === "no_results" ? "Nothing in the library covers this yet." : "Best matching passages:" }));
        if (d.sources && d.sources.length) a.append(el("ol", { class: "ask-src" }, d.sources.map((s) => el("li", {},
          el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", text: s.title }), d.answer ? null : el("div", { text: s.excerpt })))));
      } catch (e) { a.textContent = "Could not reach the librarian."; }
      log.scrollTop = log.scrollHeight;
    }
  }

  /* ------------------------------------------------------------------ shell */
  const done = new Set(store.get("done", []));
  const sections = [], navItems = [];
  const main = $("#main"), nav = $("#nav");
  $("#brandTitle").textContent = SPEC.title;
  document.title = SPEC.title;

  function moduleSection(mod, idx) {
    const sec = el("section", { class: "section", id: mod.id, "aria-label": mod.title });
    sec.append(el("div", { class: "mod-head" }, el("div", { class: "mod-badge", text: mod.icon || "📘" }),
      el("div", {}, el("h1", { text: mod.title }), mod.subtitle ? el("p", { text: mod.subtitle }) : null)));
    if (mod.objectives && mod.objectives.length) sec.append(el("div", { class: "objectives" }, el("b", { text: "🎯 By the end of this module you can:" }), el("ul", {}, mod.objectives.map((o) => el("li", { text: o })))));
    const ctx = { complete: () => markDone(mod.id) };
    sec._showHooks = [];
    sec._build = () => {
      for (const blk of mod.blocks) {
        const fn = C[blk.type]; if (!fn) continue;
        let node; try { node = fn(blk, ctx); } catch (e) { node = el("div", { class: "callout bad" }, el("b", { text: "This activity could not be displayed" }), String(e.message || e)); }
        node.classList.add("reveal"); sec.insertBefore(node, sec._footer);
        const hook = node._onShow || (node.querySelector && Array.from(node.querySelectorAll("*")).find((x) => x._onShow) || {})._onShow;
        if (hook) sec._showHooks.push(hook);
      }
      if (!mod.blocks.some((x) => x.type === "quiz")) sec.insertBefore(el("div", { class: "step-ctrl" }, el("button", { class: "btn", text: "✓ Mark module complete", onclick: () => { markDone(mod.id); toast("Module complete"); } })), sec._footer);
      sec._built = true;
    };
    sec._footer = el("div", { class: "footer-nav" },
      el("button", { class: "btn ghost", text: "◀ Previous", onclick: () => go(-1), disabled: idx === 0 ? "disabled" : null }),
      el("button", { class: "btn", text: "Next ▶", onclick: () => go(1), disabled: idx === SPEC.modules.length - 1 ? "disabled" : null }));
    sec.append(sec._footer);
    return sec;
  }

  function sourcesSection() {
    if (!SPEC.sources || !SPEC.sources.length) return null;
    const sec = el("section", { class: "section", id: "sources" }, el("div", { class: "mod-head" }, el("div", { class: "mod-badge", text: "📚" }), el("div", {}, el("h1", { text: "Sources & further reading" }))),
      el("div", { class: "card" }, el("ul", { class: "sources" }, SPEC.sources.map((s) => el("li", {}, el("a", { href: /^https?:\/\//.test(s.url) ? s.url : "#", target: "_blank", rel: "noopener noreferrer", text: s.title || s.url }))))));
    sec._build = () => {}; sec._built = true; sec._showHooks = [];
    return sec;
  }

  nav.append(el("h4", { text: "Modules" }));
  SPEC.modules.forEach((m, i) => {
    const sec = moduleSection(m, i); sections.push(sec); main.append(sec);
    const item = el("button", { class: "nav-item", onclick: () => show(i) }, el("div", { class: "num", text: m.icon && i === 0 ? m.icon : String(i) }), el("span", { text: m.title }));
    navItems.push(item); nav.append(item);
  });
  const src = sourcesSection();
  if (src) { sections.push(src); main.append(src); nav.append(el("h4", { text: "More" })); const it = el("button", { class: "nav-item", onclick: () => show(sections.length - 1) }, el("div", { class: "num", text: "📚" }), el("span", { text: "Sources" })); navItems.push(it); nav.append(it); }

  let cur = 0, first = true;
  const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))), { threshold: 0.08 }) : null;
  function show(i) {
    cur = Math.max(0, Math.min(sections.length - 1, i));
    sections.forEach((s, k) => s.classList.toggle("active", k === cur));
    navItems.forEach((n, k) => n.classList.toggle("active", k === cur));
    const sec = sections[cur]; if (!sec._built) sec._build();
    $$(".reveal", sec).forEach((r) => (io ? io.observe(r) : r.classList.add("in")));
    setTimeout(() => $$(".reveal", sec).forEach((r) => r.classList.add("in")), 2500); // never leave content hidden
    requestAnimationFrame(() => sec._showHooks.forEach((h) => { try { h(); } catch (e) { console.error(e); } }));
    document.body.classList.remove("side-open"); window.scrollTo({ top: 0, behavior: first ? "auto" : "smooth" }); main.scrollTop = 0; first = false;
    store.set("cur", cur); history.replaceState(null, "", "#" + sec.id);
  }
  function go(d) { show(cur + d); if (speaking) narrate(true); }
  function markDone(id) {
    done.add(id); store.set("done", [...done]); refreshProgress();
    if (SPEC.portal && SPEC.portal.progress_url) fetch(SPEC.portal.progress_url, { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ module_id: id }) }).catch(() => {});
  }
  function refreshProgress() {
    SPEC.modules.forEach((m, k) => navItems[k].classList.toggle("done", done.has(m.id)));
    const n = SPEC.modules.filter((m) => done.has(m.id)).length;
    $("#progBar").style.width = (n / SPEC.modules.length) * 100 + "%"; $("#progLabel").textContent = `${n} / ${SPEC.modules.length} modules complete`;
  }
  window.go = go;
  $("#prevBtn").onclick = () => go(-1); $("#nextBtn").onclick = () => go(1);
  $("#menuBtn").onclick = () => document.body.classList.toggle("side-open");
  let fs = store.get("fs", 16);
  const applyFs = () => document.documentElement.style.setProperty("--fs", fs + "px"); applyFs();
  $("#fontDown").onclick = () => { fs = Math.max(13, fs - 1); applyFs(); store.set("fs", fs); };
  $("#fontUp").onclick = () => { fs = Math.min(22, fs + 1); applyFs(); store.set("fs", fs); };
  $("#presentBtn").onclick = () => document.body.classList.toggle("present");
  const pick = $("#designPick"), designs = Array.from(pick.options).map((o) => o.value);
  const setDesign = (d) => {
    if (!designs.includes(d)) return;
    document.documentElement.setAttribute("data-design", d); pick.value = d; store.set("design", d);
    if (window.Plotly) setTimeout(() => $$(".js-plotly-plot").forEach((p) => { Plotly.relayout(p, { "font.color": cssVar("--ink") }); Plotly.Plots.resize(p); }), 50);
  };
  setDesign(new URLSearchParams(location.search).get("design") || store.get("design", document.documentElement.dataset.design));
  pick.onchange = (e) => setDesign(e.target.value);
  $("#narrateBtn").onclick = () => narrate(!speaking);
  $("#narrateLang").value = store.get("lang", "en-IN");
  $("#narrateLang").onchange = (e) => { store.set("lang", e.target.value); if (speaking) narrate(true); };
  const setTheme = (t) => { document.documentElement.setAttribute("data-theme", t); $("#themeBtn").textContent = t === "dark" ? "☀️" : "🌙"; store.set("theme", t);
    if (window.Plotly) $$(".js-plotly-plot").forEach((p) => Plotly.relayout(p, { "font.color": cssVar("--ink") })); };
  const urlTheme = new URLSearchParams(location.search).get("theme");
  setTheme(["light", "dark"].includes(urlTheme) ? urlTheme : store.get("theme", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  $("#themeBtn").onclick = () => setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
  document.addEventListener("keydown", (e) => { if (/input|textarea|select/i.test(e.target.tagName)) return; if (e.key === "ArrowRight") go(1); else if (e.key === "ArrowLeft") go(-1); else if (e.key.toLowerCase() === "p") document.body.classList.toggle("present"); });
  refreshProgress();
  if (SPEC.portal) portalUI(SPEC.portal);
  addEventListener("hashchange", () => {  // links to #m2, browser back/forward
    const i = sections.findIndex((s) => "#" + s.id === location.hash);
    if (i >= 0 && i !== cur) show(i);
  });
  const fromHash = sections.findIndex((s) => "#" + s.id === location.hash);
  show(fromHash >= 0 ? fromHash : store.get("cur", 0));
})();
