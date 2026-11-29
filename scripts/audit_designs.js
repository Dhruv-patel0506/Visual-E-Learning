// Compatibility audit: every design x light/dark x desktop/phone x module (+ all interactions per design).
// Usage: node scripts/audit_designs.js docs/output-contract/visual_formats_gallery.standalone.html /tmp/audit.jsonl
// Needs Playwright (npm i playwright). Writes one JSON line per problem, then {"done":true}. DESIGNS=a,b limits designs.
const { chromium } = require('playwright');
const DESIGNS = process.env.DESIGNS ? process.env.DESIGNS.split(",") : ["studio", "reels", "neon", "chalkboard", "notebook", "magazine", "glass", "comic", "minimal", "terminal"];
const file = process.argv[2];

const CONTRAST = () => {
  const lum = (c) => { const m = c.match(/[\d.]+/g); if (!m) return null; const k = c.startsWith("color(") ? 1 : 255; const [r, g, b] = m.slice(0, 3).map(Number).map(v => { v /= k; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return { L: .2126 * r + .7152 * g + .0722 * b, a: m[3] === undefined ? 1 : +m[3] }; };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== "none" && !/^url/.test(s.backgroundImage) && e !== document.body && e !== document.documentElement) return "image"; const l = lum(s.backgroundColor); if (l && l.a > .85) return l.L; } return lum(getComputedStyle(document.body).backgroundColor).L; };
  const sec = document.querySelector(".section.active"); const bad = [];
  const walker = document.createTreeWalker(sec || document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement; const t = walker.currentNode.textContent.trim();
    if (!t || seen.has(el) || el.closest("svg,.js-plotly-plot,.katex,iframe,pre,.mm-node")) continue; seen.add(el);
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    if (r.width < 2 || r.height < 2 || s.visibility === "hidden" || +s.opacity < .5 || el.closest("[disabled],[aria-hidden=true]")) continue;
    if (s.backgroundClip === "text" || s.webkitTextFillColor === "transparent" || (s.color.match(/[\d.]+/g) || [])[3] === "0") continue;
    const bg = bgOf(el); if (bg === "image") continue;
    const fg = lum(s.color); const hi = Math.max(fg.L, bg), lo = Math.min(fg.L, bg); const ratio = (hi + .05) / (lo + .05);
    const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && +s.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) bad.push(`${ratio.toFixed(2)} "${t.slice(0, 40)}" <${el.tagName.toLowerCase()}.${el.className}>`);
  }
  return bad;
};

(async () => {
  const b = await chromium.launch(); const problems = []; let checks = 0;
  const fs = require('fs'); const log = (o) => fs.appendFileSync(process.argv[3], JSON.stringify(o) + '\n');
  for (const d of DESIGNS) for (const theme of ["light", "dark"]) for (const vp of [{ width: 1360, height: 900 }, { width: 390, height: 844 }]) {
    const ctx = await b.newContext({ viewport: vp }); const pg = await ctx.newPage();
    const errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
    await pg.goto(`file://${file}?design=${d}&theme=${theme}`); await pg.waitForTimeout(600);
    const tag = `${d}/${theme}/${vp.width}`;
    for (let m = 0; m < 5; m++) {
      await pg.waitForTimeout(2800); checks++;
      const res = await pg.evaluate((fn) => {
        const sec = document.querySelector(".section.active"); const out = {};
        out.id = sec.id;
        out.hidden = [...sec.querySelectorAll(":scope > .reveal")].filter(x => { const r = x.getBoundingClientRect(); return r.height < 5 || !x.classList.contains("in"); }).length;
        out.overflow = document.documentElement.scrollWidth > innerWidth + 1;
        const want = sec.querySelectorAll(".plot").length, got = sec.querySelectorAll(".plot .main-svg, .plot canvas").length;
        out.plotsMissing = want && !got ? want : 0;
        out.tiny = [...sec.querySelectorAll(".opt,.flash,.order-item,.match-item,.blank,.btn,input[type=range],.step-pill,.tab")].filter(x => { const r = x.getBoundingClientRect(); return r.width < 20 || (x.type !== "range" && r.height < 18); }).map(x => x.className || x.tagName).slice(0, 4);
        out.tiny = out.tiny.length ? out.tiny : 0;
        out.contrast = (new Function("return (" + fn + ")()"))();
        return out;
      }, CONTRAST.toString());
      if (res.hidden || res.overflow || res.plotsMissing || res.tiny || res.contrast.length) log({ tag, module: res.id, ...res, contrast: res.contrast.slice(0, 6), contrastCount: res.contrast.length });
      if (m < 4) await pg.click('#nextBtn');
    }
    if (errs.length) log({ tag, errors: errs });
    await ctx.close();
  }
  // functional interactions in every design (desktop, light)
  for (const d of DESIGNS) { try {
    const pg = await b.newPage({ viewport: { width: 1360, height: 900 } }); const errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(`file://${file}?design=${d}#m1`); await pg.waitForTimeout(2500); checks++;
    const r = {};
    await pg.click('.step-ctrl .btn:has-text("Next")'); r.steps = (await pg.textContent('.step-stage h3')).startsWith("2.");
    const before = await pg.evaluate(() => document.querySelector('.lab .plot').data[0].y[40]);
    await pg.$eval('.lab input[type=range]', el => { el.value = 4; el.dispatchEvent(new Event('input')); });
    r.lab = before !== await pg.evaluate(() => document.querySelector('.lab .plot').data[0].y[40]);
    const q = await pg.$$('.quiz-q:first-child .opt'); await q[2].click(); r.quiz = await pg.$$eval('.opt.right', e => e.length) === 1;
    await pg.goto(`file://${file}?design=${d}#m2`); await pg.waitForTimeout(2500);
    await pg.click('.fnode >> nth=1', { force: true }); r.flow = (await pg.textContent('.flow-detail')).includes('KE');
    await pg.click('.flash >> nth=0'); await pg.waitForTimeout(700); r.flash = await pg.$$eval('.flash.flip', e => e.length) === 1;
    await pg.goto(`file://${file}?design=${d}#m3`); await pg.waitForTimeout(2500);
    await pg.click('text=Check order'); r.ordering = await pg.$$eval('.order-item.ok, .order-item.no', e => e.length) === 4;
    const bl = await pg.$$('.blank'); await bl[0].fill('length'); await bl[1].fill('g'); await bl[2].fill('2');
    await pg.click('.fill-text ~ .step-ctrl .btn >> nth=0'); r.fill = await pg.$$eval('.blank.ok', e => e.length) === 3;
    await (await pg.$$('.match-grid > div:first-child .match-item'))[0].click();
    const rights = await pg.$$('.match-grid > div:last-child .match-item'); const texts = await Promise.all(rights.map(x => x.textContent()));
    await rights[texts.indexOf('Time period (s)')].click(); r.match = await pg.$$eval('.match-item.right', e => e.length) === 2;
    r.video = await pg.$$eval('.video-wrap iframe', e => e.length) === 1;
    await pg.goto(`file://${file}?design=${d}#m0`); await pg.waitForTimeout(2000);
    await pg.click('.tab >> nth=1'); r.tabs = await pg.$eval('.tab-panel.on', e => e.textContent.includes('a = '));
    await pg.selectOption('#designPick', d === 'studio' ? 'neon' : 'studio'); r.picker = await pg.evaluate(() => document.documentElement.dataset.design) !== d;
    const failed = Object.entries(r).filter(([, v]) => !v).map(([k]) => k);
    if (failed.length || errs.length) log({ tag: `${d}/interactions`, failed, errors: errs });
    await pg.close();
  } catch (e) { log({ tag: `${d}/interactions`, crash: String(e).slice(0, 300) }); } }
  log({ done: true, checks });
  await b.close();
})();
