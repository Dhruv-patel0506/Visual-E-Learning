import { CURRICULA } from "../../content/curricula";
import { esc, icon, toast, modal } from "../ui";
import { store, type Flow, type FlowNode } from "../store";
import { lessonStatus, meta } from "../lessons";
import { api, backend } from "../api";
import { generateAndWait } from "./lesson";
import { setPageKeys } from "../keys";
import { setAccent } from "../themes";

/**
 * Workbench: teachers drag topics from the catalog onto a board, connect them into a
 * teaching flow, set depth/3D/practice per topic, and have Claude generate each lesson.
 * Works with mouse, pen and touch (pointer events, no HTML5 drag-and-drop).
 */
const NODE_W = 230;
const NODE_H = 96;
const uid = () => Math.random().toString(36).slice(2, 10);

export function topoOrder(f: Flow): FlowNode[] {
  const indeg = new Map(f.nodes.map((n) => [n.id, 0]));
  f.edges.forEach((e) => indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1));
  const byX = (a: FlowNode, b: FlowNode) => a.x - b.x || a.y - b.y;
  const q = f.nodes.filter((n) => !indeg.get(n.id)).sort(byX);
  const out: FlowNode[] = [];
  while (q.length) {
    const n = q.shift()!;
    out.push(n);
    f.edges.filter((e) => e.from === n.id).forEach((e) => {
      indeg.set(e.to, indeg.get(e.to)! - 1);
      if (indeg.get(e.to) === 0) q.push(f.nodes.find((x) => x.id === e.to)!);
    });
    q.sort(byX);
  }
  // cycles: append the rest by position
  return out.length === f.nodes.length ? out : [...out, ...f.nodes.filter((n) => !out.includes(n)).sort(byX)];
}

const blank = (): Flow => ({ id: uid(), name: "Untitled flow", audience: "", nodes: [], edges: [], updated: Date.now() });

export function workbenchView(el: HTMLElement, flowId?: string) {
  setAccent();
  const flows = store.flows();
  let flow: Flow = flows.find((f) => f.id === flowId) ?? flows[0] ?? sample();
  let selected: string | null = null;
  let filter = "all";
  const busy = new Set<string>();

  el.innerHTML = `
  <div class="wbench">
    <header class="wb-head">
      <div class="wb-title">${icon("flow", 22)}<input class="flow-name" aria-label="Flow name"/><select class="flow-pick" aria-label="Open a saved flow"></select></div>
      <div class="wb-actions">
        <button class="ghost sm" data-new>New</button>
        <button class="ghost sm" data-suggest>${icon("ask", 14)} Suggest a flow</button>
        <button class="ghost sm" data-arrange>${icon("grid", 14)} Auto-arrange</button>
        <button class="ghost sm" data-gen>${icon("wand", 14)} Generate content</button>
        <a class="primary sm" data-play>${icon("play", 14)} Open as course</a>
      </div>
    </header>
    <div class="wb-body">
      <aside class="palette">
        <div class="pal-head"><b>Topics</b><span class="muted small">drag onto the board, or tap to append</span></div>
        <input type="search" class="pal-search" placeholder="Search 140+ topics"/>
        <div class="pal-filter"></div>
        <div class="pal-list"></div>
        <button class="ghost sm" data-custom>+ Custom topic</button>
      </aside>
      <div class="board-scroll"><div class="board"><svg class="edges-layer"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10z" fill="currentColor"/></marker></defs><g></g><path class="temp-edge" d=""/></svg><div class="nodes-layer"></div>
        <div class="board-empty"><b>Drag topics here to build a teaching flow</b><span>Connect the right dot of one topic to the next. Claude generates each lesson in order, so later lessons build on earlier ones.</span></div></div></div>
      <aside class="inspector"></aside>
    </div>
  </div>`;

  const nameIn = el.querySelector<HTMLInputElement>(".flow-name")!;
  const pick = el.querySelector<HTMLSelectElement>(".flow-pick")!;
  const board = el.querySelector<HTMLElement>(".board")!;
  const scroller = el.querySelector<HTMLElement>(".board-scroll")!;
  const nodesL = el.querySelector<HTMLElement>(".nodes-layer")!;
  const edgesG = el.querySelector<SVGGElement>(".edges-layer g")!;
  const temp = el.querySelector<SVGPathElement>(".temp-edge")!;
  const insp = el.querySelector<HTMLElement>(".inspector")!;

  const save = () => {
    store.saveFlow(flow);
    refreshPick();
  };
  function refreshPick() {
    const all = store.flows();
    pick.innerHTML = all.map((f) => `<option value="${f.id}" ${f.id === flow.id ? "selected" : ""}>${esc(f.name)} (${f.nodes.length})</option>`).join("") || `<option>${esc(flow.name)}</option>`;
  }
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
  };

  function renderEdges() {
    edgesG.innerHTML = flow.edges
      .map((e, i) => {
        const a = flow.nodes.find((n) => n.id === e.from), b = flow.nodes.find((n) => n.id === e.to);
        if (!a || !b) return "";
        return `<path class="edge" data-i="${i}" d="${curve(a.x + NODE_W, a.y + NODE_H / 2, b.x, b.y + NODE_H / 2)}" marker-end="url(#arrow)"/>`;
      })
      .join("");
  }

  function status(n: FlowNode) {
    if (busy.has(n.id)) return `<span class="tag gen spin">generating…</span>`;
    const s = lessonStatus(n.lessonId);
    return s === "authored" ? `<span class="tag ok">ready</span>` : s === "generated" ? `<span class="tag gen">generated</span>` : `<span class="tag todo">to generate</span>`;
  }

  function render() {
    nameIn.value = flow.name;
    el.querySelector<HTMLAnchorElement>("[data-play]")!.href = `#flow-${flow.id}`;
    const order = topoOrder(flow);
    nodesL.innerHTML = flow.nodes
      .map((n) => {
        const c = CURRICULA.find((x) => x.id === n.curriculum);
        return `<div class="fnode ${selected === n.id ? "sel" : ""}" data-id="${n.id}" style="left:${n.x}px;top:${n.y}px;width:${NODE_W}px;--a:${c?.accent ?? "#64748b"};--b:${c?.accent2 ?? "#94a3b8"}">
          <span class="port in" data-port="in"></span>
          <div class="fn-top"><span class="fn-order">${order.indexOf(n) + 1}</span><span class="fn-cur">${esc(c?.title ?? "Custom")}</span>${status(n)}</div>
          <b class="fn-title">${esc(n.title)}</b>
          <div class="fn-meta"><span>${n.depth}</span><span>${n.minutes} min</span><span>3D: ${n.threeD}</span><span>${n.practice} Qs</span></div>
          <span class="port out" data-port="out" title="Drag to connect"></span></div>`;
      })
      .join("");
    el.querySelector<HTMLElement>(".board-empty")!.hidden = flow.nodes.length > 0;
    renderEdges();
    renderInspector();
  }

  function renderInspector() {
    const n = flow.nodes.find((x) => x.id === selected);
    if (!n) {
      const order = topoOrder(flow);
      const mins = flow.nodes.reduce((s, x) => s + x.minutes, 0);
      insp.innerHTML = `<h3>Flow</h3>
        <label>Name<input data-f="name" value="${esc(flow.name)}"/></label>
        <label>Audience<input data-f="audience" value="${esc(flow.audience)}" placeholder="e.g. 2nd-year BCA, knows Excel"/></label>
        <div class="flow-stats"><div><b>${flow.nodes.length}</b><span>topics</span></div><div><b>${Math.round(mins / 60 * 10) / 10}h</b><span>teaching</span></div><div><b>${flow.nodes.filter((x) => lessonStatus(x.lessonId) !== "todo").length}</b><span>ready</span></div></div>
        <h4>Teaching order</h4><ol class="plain order">${order.map((x) => `<li>${esc(x.title)}</li>`).join("") || `<li class="muted">Empty</li>`}</ol>
        <button class="ghost sm danger" data-delflow>${icon("trash", 14)} Delete flow</button>`;
      insp.querySelectorAll<HTMLInputElement>("[data-f]").forEach((i) =>
        i.addEventListener("input", () => {
          (flow as unknown as Record<string, string>)[i.dataset.f!] = i.value;
          if (i.dataset.f === "name") nameIn.value = i.value;
          save();
        }),
      );
      insp.querySelector("[data-delflow]")!.addEventListener("click", () => {
        if (!confirm(`Delete “${flow.name}”?`)) return;
        store.deleteFlow(flow.id);
        flow = store.flows()[0] ?? blank();
        selected = null;
        refreshPick();
        render();
      });
      return;
    }
    const m = meta(n.lessonId);
    insp.innerHTML = `<h3>${esc(n.title)}</h3><p class="muted small">${esc(m ? `${m.curriculum.title} · ${m.course.title} · ${m.module.title}` : "Custom topic")}</p>
      <label>Depth<select data-k="depth">${["overview", "standard", "deep"].map((d) => `<option ${n.depth === d ? "selected" : ""}>${d}</option>`).join("")}</select></label>
      <label>Minutes<input type="number" min="10" max="180" step="5" data-k="minutes" value="${n.minutes}"/></label>
      <label>3D overlay<select data-k="threeD">${[["auto", "Only if spatial"], ["always", "Always"], ["never", "Never"]].map(([v, t]) => `<option value="${v}" ${n.threeD === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Practice questions<input type="number" min="0" max="15" data-k="practice" value="${n.practice}"/></label>
      <label class="check"><input type="checkbox" data-k="market" ${n.market ? "checked" : ""}/> Then-vs-now market context</label>
      <label>Notes for Claude<textarea rows="4" data-k="notes" placeholder="Examples to use, what students already know…">${esc(n.notes)}</textarea></label>
      <div class="row"><a class="ghost sm" href="#lesson-${esc(n.lessonId)}">Open lesson</a><button class="ghost sm danger" data-del>${icon("trash", 14)} Remove</button></div>`;
    insp.querySelectorAll<HTMLInputElement>("[data-k]").forEach((i) =>
      i.addEventListener(i.type === "checkbox" || i.tagName === "SELECT" ? "change" : "input", () => {
        const k = i.dataset.k as keyof FlowNode;
        (n as unknown as Record<string, unknown>)[k] = i.type === "checkbox" ? i.checked : i.type === "number" ? Number(i.value) : i.value;
        save();
        const card = nodesL.querySelector(`[data-id="${n.id}"] .fn-meta`);
        if (card) card.innerHTML = `<span>${n.depth}</span><span>${n.minutes} min</span><span>3D: ${n.threeD}</span><span>${n.practice} Qs</span>`;
      }),
    );
    insp.querySelector("[data-del]")!.addEventListener("click", () => removeNode(n.id));
  }

  function removeNode(id: string) {
    flow.nodes = flow.nodes.filter((x) => x.id !== id);
    flow.edges = flow.edges.filter((e) => e.from !== id && e.to !== id);
    selected = null;
    save();
    render();
  }

  function addNode(lessonId: string, title: string, curriculum: string, x?: number, y?: number, link = true) {
    const last = topoOrder(flow).at(-1);
    const n: FlowNode = {
      id: uid(), lessonId, title, curriculum,
      x: x ?? (last ? last.x + NODE_W + 60 : 40), y: y ?? (last ? last.y : 60),
      depth: "standard", minutes: 45, threeD: "auto", market: true, practice: 6, notes: "",
    };
    if (x === undefined && n.x > 1900) { n.x = 40; n.y = (last?.y ?? 60) + NODE_H + 70; }
    flow.nodes.push(n);
    if (link && last && x === undefined) flow.edges.push({ from: last.id, to: n.id });
    selected = n.id;
    save();
    render();
    nodesL.querySelector(`[data-id="${n.id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    return n;
  }

  /* ----- palette ----- */
  const palList = el.querySelector<HTMLElement>(".pal-list")!;
  const palFilter = el.querySelector<HTMLElement>(".pal-filter")!;
  const palSearch = el.querySelector<HTMLInputElement>(".pal-search")!;
  palFilter.innerHTML = [`<button data-c="all" class="on">All</button>`, ...CURRICULA.map((c) => `<button data-c="${c.id}" style="--a:${c.accent}">${esc(c.title)}</button>`)].join("");
  palFilter.querySelectorAll<HTMLElement>("button").forEach((b) =>
    b.addEventListener("click", () => {
      filter = b.dataset.c!;
      palFilter.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      renderPalette();
    }),
  );
  function renderPalette() {
    const q = palSearch.value.trim().toLowerCase();
    palList.innerHTML = CURRICULA.filter((c) => filter === "all" || c.id === filter)
      .map((c) => {
        const items = c.courses.flatMap((co) => co.modules.flatMap((m) => m.lessons.map((l) => ({ l, m, co })))).filter(({ l, m }) => !q || `${l.title} ${m.title}`.toLowerCase().includes(q));
        if (!items.length) return "";
        return `<div class="pal-group"><h5 style="--a:${c.accent}">${esc(c.title)}</h5>${items
          .map(({ l, m }) => `<div class="pal-item" data-lesson="${l.id}" data-title="${esc(l.title)}" data-cur="${c.id}" style="--a:${c.accent}" title="${esc(m.title)}"><span class="dot"></span><span>${esc(l.title)}</span>${lessonStatus(l.id) !== "todo" ? icon("check", 14) : ""}</div>`)
          .join("")}</div>`;
      })
      .join("");
  }
  palSearch.addEventListener("input", renderPalette);
  renderPalette();

  let ghost: HTMLElement | null = null;
  palList.addEventListener("pointerdown", (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>(".pal-item");
    if (!item) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY;
    let dragging = false;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) {
        dragging = true;
        ghost = document.createElement("div");
        ghost.className = "drag-ghost";
        ghost.style.setProperty("--a", item.style.getPropertyValue("--a"));
        ghost.textContent = item.dataset.title!;
        document.body.appendChild(ghost);
        board.classList.add("drop-ready");
      }
      if (ghost) ghost.style.transform = `translate(${ev.clientX + 8}px, ${ev.clientY + 8}px)`;
    };
    const up = (ev: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      board.classList.remove("drop-ready");
      ghost?.remove();
      ghost = null;
      if (!dragging) return void addNode(item.dataset.lesson!, item.dataset.title!, item.dataset.cur!);
      const r = board.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      if (ev.clientX < sr.left || ev.clientX > sr.right || ev.clientY < sr.top || ev.clientY > sr.bottom) return;
      addNode(item.dataset.lesson!, item.dataset.title!, item.dataset.cur!, Math.max(10, ev.clientX - r.left - NODE_W / 2), Math.max(10, ev.clientY - r.top - NODE_H / 2), false);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  });

  /* ----- moving nodes and connecting ports ----- */
  board.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    const edge = t.closest<SVGPathElement>(".edge");
    if (edge) {
      const i = Number(edge.dataset.i);
      flow.edges.splice(i, 1);
      save();
      renderEdges();
      toast("Connection removed");
      return;
    }
    const nodeEl = t.closest<HTMLElement>(".fnode");
    if (!nodeEl) {
      selected = null;
      render();
      return;
    }
    const n = flow.nodes.find((x) => x.id === nodeEl.dataset.id)!;
    const r = board.getBoundingClientRect();
    if (t.dataset.port === "out") {
      e.preventDefault();
      const x1 = n.x + NODE_W, y1 = n.y + NODE_H / 2;
      const move = (ev: PointerEvent) => temp.setAttribute("d", curve(x1, y1, ev.clientX - r.left, ev.clientY - r.top));
      const up = (ev: PointerEvent) => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        temp.setAttribute("d", "");
        const target = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>(".fnode");
        const to = target?.dataset.id;
        if (to && to !== n.id && !flow.edges.some((x) => x.from === n.id && x.to === to)) {
          flow.edges.push({ from: n.id, to });
          save();
          render();
        }
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      return;
    }
    if ((t as HTMLElement).closest("a,button,input")) return;
    e.preventDefault();
    selected = n.id;
    nodesL.querySelectorAll(".fnode").forEach((x) => x.classList.toggle("sel", x === nodeEl));
    renderInspector();
    const ox = e.clientX - n.x, oy = e.clientY - n.y;
    nodeEl.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      n.x = Math.max(0, ev.clientX - ox);
      n.y = Math.max(0, ev.clientY - oy);
      nodeEl.style.left = `${n.x}px`;
      nodeEl.style.top = `${n.y}px`;
      renderEdges();
    };
    const up = () => {
      nodeEl.removeEventListener("pointermove", move);
      nodeEl.removeEventListener("pointerup", up);
      save();
      render();
    };
    nodeEl.addEventListener("pointermove", move);
    nodeEl.addEventListener("pointerup", up);
  });

  /* ----- toolbar ----- */
  nameIn.addEventListener("input", () => {
    flow.name = nameIn.value;
    save();
  });
  pick.addEventListener("change", () => {
    flow = store.flows().find((f) => f.id === pick.value) ?? flow;
    selected = null;
    render();
  });
  el.querySelector("[data-new]")!.addEventListener("click", () => {
    flow = blank();
    selected = null;
    save();
    render();
  });
  el.querySelector("[data-arrange]")!.addEventListener("click", () => {
    topoOrder(flow).forEach((n, i) => {
      n.x = 40 + (i % 4) * (NODE_W + 70);
      n.y = 60 + Math.floor(i / 4) * (NODE_H + 80);
    });
    save();
    render();
  });
  el.querySelector("[data-custom]")!.addEventListener("click", () => {
    modal("Custom topic", `<label>Topic title<input name="t" placeholder="e.g. GST invoicing in Excel"/></label><label>Curriculum<select name="c">${CURRICULA.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("")}</select></label><button class="primary" data-ok>Add to board</button>`, (body, close) => {
      body.querySelector("[data-ok]")!.addEventListener("click", () => {
        const t = body.querySelector<HTMLInputElement>("[name=t]")!.value.trim();
        if (!t) return;
        const c = body.querySelector<HTMLSelectElement>("[name=c]")!.value;
        addNode(`custom-${t.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${uid().slice(0, 4)}`, t, c);
        close();
      });
    });
  });
  el.querySelector("[data-suggest]")!.addEventListener("click", () => suggest());
  el.querySelector("[data-gen]")!.addEventListener("click", () => generateAll());

  function suggest() {
    modal("Suggest a flow", `<label>What should students be able to do?<textarea name="g" rows="3" placeholder="e.g. Analyse a retail sales dataset and present a dashboard"></textarea></label>
      <label>Curriculum<select name="c"><option value="">Any</option>${CURRICULA.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("")}</select></label><button class="primary" data-ok>${icon("ask", 16)} Build flow</button>`, (body, close) => {
      body.querySelector("[data-ok]")!.addEventListener("click", async () => {
        const goal = body.querySelector<HTMLTextAreaElement>("[name=g]")!.value.trim();
        const cur = body.querySelector<HTMLSelectElement>("[name=c]")!.value;
        if (!goal) return;
        let picks: { lessonId: string; title: string }[] = [];
        let name = goal.slice(0, 48);
        if ((await backend()) !== null) {
          try {
            const r = await api.suggestFlow(goal, cur);
            picks = r.lessons;
            name = r.name;
          } catch (e) {
            toast(`Claude unavailable (${(e as Error).message}); using catalog search`);
          }
        }
        if (!picks.length) picks = keywordFlow(goal, cur);
        if (!picks.length) return toast("No matching topics; try different words");
        flow = { ...blank(), name, audience: "" };
        picks.forEach((p) => {
          const m = meta(p.lessonId);
          addNode(p.lessonId, m?.lesson.title ?? p.title, m?.curriculum.id ?? cur);
        });
        selected = null;
        save();
        render();
        close();
      });
    });
  }

  async function generateAll() {
    const order = topoOrder(flow);
    const todo = order.filter((n) => lessonStatus(n.lessonId) === "todo");
    if (!todo.length) return toast("Every topic in this flow is ready");
    if ((await backend()) === null) return toast(`${todo.length} topics need generating. Start the CourseCanvas server (npm run server) with your Claude API key.`);
    toast(`Generating ${todo.length} lessons in teaching order…`);
    for (const n of todo) {
      busy.add(n.id);
      render();
      try {
        const lesson = await generateAndWait(n.lessonId, { title: n.title, curriculum: n.curriculum, depth: n.depth, minutes: n.minutes, threeD: n.threeD, market: n.market, practice: n.practice, notes: [n.notes, flow.audience && `Audience: ${flow.audience}`, `Flow: ${order.map((x) => x.title).join(" → ")}`].filter(Boolean).join("\n") }, () => {});
        store.setGenerated(lesson);
      } catch (e) {
        toast(`${n.title}: ${(e as Error).message}`);
      }
      busy.delete(n.id);
      render();
    }
  }

  setPageKeys((e) => {
    if ((e.key === "Delete" || e.key === "Backspace") && selected) return removeNode(selected), true;
    return false;
  });
  refreshPick();
  if (!store.flows().some((f) => f.id === flow.id)) save();
  render();
}

function keywordFlow(goal: string, cur: string) {
  const ws = goal.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const hits: { lessonId: string; title: string; s: number; i: number }[] = [];
  let i = 0;
  for (const c of CURRICULA) {
    if (cur && c.id !== cur) continue;
    for (const co of c.courses)
      for (const m of co.modules)
        for (const l of m.lessons) {
          const hay = `${l.title} ${m.title} ${co.title} ${c.title}`.toLowerCase();
          const s = ws.reduce((k, w) => k + (hay.includes(w) ? 1 : 0), 0);
          hits.push({ lessonId: l.id, title: l.title, s, i: i++ });
        }
  }
  const top = hits.filter((h) => h.s > 0).sort((a, b) => b.s - a.s).slice(0, 6);
  return (top.length ? top : hits.slice(0, 5)).sort((a, b) => a.i - b.i);
}

function sample(): Flow {
  const ids = ["sql-select-where-and-order-by", "sql-group-by-and-having", "sql-window-functions", "bi-funnels-and-conversion-analysis", "cac-ltv-roas"];
  const f: Flow = { id: uid(), name: "Sample: Analytics for marketers", audience: "MBA marketing batch, knows Excel", nodes: [], edges: [], updated: Date.now() };
  ids.forEach((id, i) => {
    const m = meta(id);
    if (!m) return;
    f.nodes.push({ id: `n${i}`, lessonId: id, title: m.lesson.title, curriculum: m.curriculum.id, x: 40 + (i % 3) * 300, y: 60 + Math.floor(i / 3) * 190, depth: "standard", minutes: 45, threeD: "auto", market: true, practice: 6, notes: "" });
  });
  f.nodes.forEach((n, i) => i && f.edges.push({ from: f.nodes[i - 1].id, to: n.id }));
  return f;
}

export function flowView(el: HTMLElement, id: string) {
  const f = store.flows().find((x) => x.id === id);
  if (!f) return void (el.innerHTML = `<p class="empty">Flow not found. <a href="#workbench">Open the Workbench</a></p>`);
  const order = topoOrder(f);
  el.innerHTML = `<nav class="crumbs"><a href="#workbench">Workbench</a>${icon("chev", 14)}<span>${esc(f.name)}</span></nav>
    <section class="course-hero"><div><span class="pill">Teacher-designed flow</span><h1>${esc(f.name)}</h1><p class="lead">${esc(f.audience || "")}</p>
    <div class="hero-cta">${order[0] ? `<a class="primary" href="#lesson-${order[0].lessonId}">${icon("play", 16)} Start</a>` : ""}<a class="ghost" href="#workbench-${f.id}">${icon("flow", 16)} Edit flow</a></div></div></section>
    <ol class="flow-list">${order
      .map((n, i) => {
        const c = CURRICULA.find((x) => x.id === n.curriculum);
        const s = lessonStatus(n.lessonId);
        return `<li style="--a:${c?.accent ?? "#64748b"}"><span class="fn-order">${i + 1}</span><div><b>${esc(n.title)}</b><span class="muted small">${esc(c?.title ?? "")} · ${n.minutes} min · ${n.depth}</span></div>
        ${s === "todo" ? `<span class="tag todo">to generate</span>` : `<span class="tag ok">ready</span>`}<a class="ghost sm" href="#lesson-${esc(n.lessonId)}">Open</a>${s !== "todo" ? `<a class="ghost sm" href="#practice-${esc(n.lessonId)}">Practice</a>` : ""}</li>`;
      })
      .join("")}</ol>`;
}
