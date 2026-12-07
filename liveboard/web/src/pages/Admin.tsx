// The owner's page: AI usage and cost per month (and per institution), what to charge, provider keys ("plugins"),
// which provider does which job, and the price list. Needs the server's ADMIN_TOKEN; keys never come back to the page.
import { useEffect, useState } from "react";
import { download } from "../saveBoard.ts";

type Prices = Record<string, [number, number]>;
interface Settings { roles: Record<string, string[]>; prices: Prices; markup: number; demo: "auto" | "on" | "off"; budgetUsd: number }
interface Row { provider: string; model: string; role: string; requests: number; tokensIn: number; tokensOut: number; seconds?: number; chars?: number; priced: boolean; costUsd: number; chargeUsd: number }
interface Inst { slug: string; name: string; provider: string; model: string; tokensIn: number; tokensOut: number; events: number; costUsd: number; chargeUsd: number }
interface Usage { month: string; months: string[]; markup: number; rows: Row[]; total: Omit<Row, "provider" | "model" | "role" | "priced">; institutions: Inst[] | null }
interface Field { name: string; group: "teaching" | "voice" | "video"; secret: boolean; set: boolean; from: string; hint: string }
interface Keys { storeReady: boolean; providers: string[]; fields: Field[]; tests: { id: string; group: string }[] }
interface Tested { ok: boolean; ms: number; detail: string }
const GROUPS = [
  ["teaching", "🧠 Teaching & explaining", "The AI that plans, draws, explains and answers. Best quality per dollar: Claude (Haiku for volume, Sonnet or Opus for depth), with Gemini Flash-Lite as the cheap backup."],
  ["voice", "🗣 Talking (studio voice)", "Narration in a human voice instead of the device's. ElevenLabs sounds best; Google Chirp 3 HD costs less. VOICE_PROVIDER: elevenlabs, google or browser."],
  ["video", "🎬 Video clips", "Cinematic clips, made once per topic. Higgsfield (key id + secret) or Google Veo (uses the Gemini key; set VEO_MODEL). VIDEO_PROVIDER: higgsfield or veo."],
] as const;
const HINTS: Record<string, string> = { ELEVENLABS_VOICE_ID: "voice id (Test lists them)", ELEVENLABS_MODEL: "eleven_multilingual_v2", GOOGLE_TTS_VOICE: "en-US-Chirp3-HD-Charon",
  VEO_MODEL: "model id (Test lists them)", HIGGSFIELD_VIDEO_PATH: "bytedance/seedance-2.0/text-to-video", VOICE_PROVIDER: "elevenlabs / google / browser", VIDEO_PROVIDER: "higgsfield / veo" };
interface Health { name: string; model: string; configured: boolean; status: string; today: { requests: number; errors: number }; lastError: string }

const JOBS: [string, string][] = [["buddy", "LiveBoard Buddy (sees the student's screen)"], ["explain", "Explaining: lessons, live tutor, code labs"], ["model3d", "3D models"]];
const usd = (n: number) => `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
const num = (n: number) => n.toLocaleString();

export function Admin() {
  const [token, setToken] = useState(() => { try { return sessionStorage.getItem("lb-admin") ?? ""; } catch { return ""; } });
  const [tab, setTab] = useState<"usage" | "keys" | "jobs" | "prices">("usage"), [err, setErr] = useState(""), [note, setNote] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null), [keys, setKeys] = useState<Keys | null>(null), [settings, setSettings] = useState<Settings | null>(null);
  const [tested, setTested] = useState<Record<string, Tested | "…">>({});
  const [health, setHealth] = useState<Health[]>([]), [month, setMonth] = useState(""), [edits, setEdits] = useState<Record<string, string>>({});

  const call = async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const r = await fetch(path, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}`, "content-type": "application/json" } });
    if (r.status === 401) throw new Error("Wrong admin token (ADMIN_TOKEN on the server).");
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`);
    return (path.includes("format=csv") ? r.blob() : r.json()) as Promise<T>;
  };
  const load = async () => {
    setErr("");
    try {
      const [u, k, s, h] = await Promise.all([call<Usage>(`/api/admin/usage${month ? `?month=${month}` : ""}`), call<Keys>("/api/admin/keys"),
        call<Settings>("/api/admin/settings"), call<Health[]>("/api/admin/providers")]);
      setUsage(u); setKeys(k); setSettings(s); setHealth(h);
      try { sessionStorage.setItem("lb-admin", token); } catch { /* private mode */ }
    } catch (e) { setErr((e as Error).message); }
  };
  useEffect(() => { if (token) void load(); }, [month]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveKeys = async () => {
    try { setKeys(await call<Keys>("/api/admin/keys", { method: "PUT", body: JSON.stringify({ values: edits }) })); setEdits({}); setNote("Saved. New keys are used from the next AI call."); setHealth(await call<Health[]>("/api/admin/providers")); }
    catch (e) { setErr((e as Error).message); }
  };
  const test = async (id: string) => {
    setTested((t) => ({ ...t, [id]: "…" }));
    try { const r = await call<Tested>("/api/admin/test", { method: "POST", body: JSON.stringify({ id }) }); setTested((t) => ({ ...t, [id]: r })); }
    catch (e) { setTested((t) => ({ ...t, [id]: { ok: false, ms: 0, detail: (e as Error).message } })); }
  };
  const saveSettings = async (next: Partial<Settings>) => {
    try { setSettings(await call<Settings>("/api/admin/settings", { method: "PUT", body: JSON.stringify(next) })); setNote("Saved."); } catch (e) { setErr((e as Error).message); }
  };

  if (!usage) return (
    <main className="admin">
      <h1>LiveBoard admin</h1>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void load(); }}>
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Admin token" aria-label="Admin token" autoComplete="current-password" />
        <button className="primary" disabled={!token}>Open</button>
      </form>
      {err && <p className="error">{err}</p>}
      <p className="muted small">The token is the server's ADMIN_TOKEN. It stays in this tab only.</p>
    </main>
  );

  const providerNames = [...new Set(health.map((h) => h.name.split(":")[0]))];
  return (
    <main className="admin">
      <header className="row"><h1>LiveBoard admin</h1>
        <nav className="modes">{(["usage", "keys", "jobs", "prices"] as const).map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => { setTab(t); setNote(""); }}>
          {{ usage: "💰 Usage & billing", keys: "🔑 API keys", jobs: "🧭 Who does what", prices: "🏷 Prices" }[t]}</button>)}</nav></header>
      {err && <p className="error">{err}</p>}{note && <p className="notice small">{note}</p>}

      {tab === "usage" && <section>
        {settings && <div className="key-group">
          <h3>🛡 Spending safety</h3>
          <div className="row">
            <label>AI mode <select value={settings.demo} onChange={(e) => void saveSettings({ demo: e.target.value as Settings["demo"] })}>
              <option value="auto">Auto: demo until a key is added</option><option value="on">Demo: free samples, no AI calls</option><option value="off">Live: real AI only</option></select></label>
            <label>Monthly budget in US dollars (0 = no cap) <input type="number" min={0} step={1} defaultValue={settings.budgetUsd} key={settings.budgetUsd}
              onBlur={(e) => { if (Number(e.target.value) !== settings.budgetUsd) void saveSettings({ budgetUsd: Number(e.target.value) }); }} /></label>
          </div>
          <p className="muted small">{health.some((h) => h.name === "demo")
            ? "Demo mode is on: lessons, 3D models and the buddy answer from the sample files in demo/. Nothing is billed."
            : "Live AI is on."} {settings.budgetUsd > 0 && <>Spent this month: {usd(usage.total.costUsd)} of {usd(settings.budgetUsd)}. At the budget, paid AI, voice and video stop until next month or until you raise it.</>}</p>
        </div>}
        <div className="row">
          <label>Month <select value={usage.month} onChange={(e) => setMonth(e.target.value)}>{[...new Set([usage.month, ...usage.months])].map((m) => <option key={m}>{m}</option>)}</select></label>
          <button onClick={() => void call<Blob>(`/api/admin/usage?month=${usage.month}&format=csv`).then((b) => download(b, `liveboard-usage-${usage.month}.csv`)).catch((e) => setErr(e.message))}>⬇ CSV for billing</button>
          <button onClick={() => void load()}>⟳ Refresh</button>
        </div>
        <div className="admin-cards">
          <div><strong>{num(usage.total.requests)}</strong><span>AI calls</span></div>
          <div><strong>{num(usage.total.tokensIn + usage.total.tokensOut)}</strong><span>tokens</span></div>
          <div><strong>{usd(usage.total.costUsd)}</strong><span>our cost</span></div>
          <div><strong>{usd(usage.total.chargeUsd)}</strong><span>to charge (×{usage.markup})</span></div>
        </div>
        <table className="admin-table"><thead><tr><th>Provider</th><th>Model</th><th>Job</th><th>Calls</th><th>Tokens in</th><th>Tokens out</th><th>Cost</th><th>Charge</th></tr></thead>
          <tbody>{usage.rows.map((r) => <tr key={`${r.provider}${r.model}${r.role}`}><td>{r.provider}</td><td>{r.model}{!r.priced && <span className="muted" title="No price set for this model"> (no price)</span>}</td><td>{r.role || "other"}</td>
            <td>{num(r.requests)}</td><td>{num(r.tokensIn)}</td><td>{r.seconds ? `${num(r.seconds)} s video` : r.chars ? `${num(r.chars)} characters` : num(r.tokensOut)}</td><td>{usd(r.costUsd)}</td><td>{usd(r.chargeUsd)}</td></tr>)}
            {!usage.rows.length && <tr><td colSpan={8} className="muted">No AI calls this month yet. Saved lessons, 3D models and scenes are reused for free and don't appear here.</td></tr>}</tbody></table>
        {usage.institutions ? <>
          <h2>Per institution</h2>
          <table className="admin-table"><thead><tr><th>Institution</th><th>Provider</th><th>Calls</th><th>Tokens</th><th>Cost</th><th>Charge</th></tr></thead>
            <tbody>{usage.institutions.map((i) => <tr key={i.slug + i.provider}><td>{i.name} <span className="muted">({i.slug})</span></td><td>{i.provider} {i.model}</td><td>{num(i.events)}</td>
              <td>{num(i.tokensIn + i.tokensOut)}</td><td>{usd(i.costUsd)}</td><td>{usd(i.chargeUsd)}</td></tr>)}</tbody></table>
        </> : <p className="muted small">Per-institution totals need institutions mode (DATABASE_URL): lessons are then tied to an institution's seat.</p>}
        <h2>Providers today</h2>
        <table className="admin-table"><thead><tr><th>Provider</th><th>Model</th><th>Status</th><th>Calls</th><th>Errors</th><th>Last error</th></tr></thead>
          <tbody>{health.map((h) => <tr key={h.name}><td>{h.name}</td><td>{h.model}</td><td>{h.configured ? h.status : "no key"}</td><td>{h.today.requests}</td><td>{h.today.errors}</td><td className="small">{h.lastError}</td></tr>)}</tbody></table>
      </section>}

      {tab === "keys" && keys && <section>
        {!keys.storeReady && <p className="notice">To save keys from this page, set <code>KEYS_SECRET</code> (32+ random characters) on the server. Until then keys come only from the server's environment.</p>}
        <p className="muted small">Paste a key to add or replace it; leave a field empty to keep it. Keys are stored encrypted on the server and never shown again.
          Save, then press Test. Tests are free: they only list what the key can use (models, voices) and never generate anything.</p>
        {GROUPS.map(([g, title, help]) => <div key={g} className="key-group">
        <h3>{title}</h3><p className="muted small">{help}</p>
        <table className="admin-table"><tbody>{keys.fields.filter((f) => f.group === g).map((f) => <tr key={f.name}>
          <td><code>{f.name}</code></td><td className="small">{f.set ? `set (${f.from}) ${f.hint}` : <span className="muted">not set</span>}</td>
          <td><input type={f.secret ? "password" : "text"} autoComplete="off" value={edits[f.name] ?? ""} placeholder={f.secret ? "paste new key" : HINTS[f.name] ?? (f.name.endsWith("_MODEL") ? "model id" : "value")} aria-label={f.name}
            onChange={(e) => setEdits({ ...edits, [f.name]: e.target.value })} disabled={!keys.storeReady} /></td>
          <td>{f.from === "admin page" && <button disabled={!keys.storeReady} onClick={() => setEdits({ ...edits, [f.name]: "" })} title="Remove on save">Remove</button>}</td></tr>)}</tbody></table>
        <div className="tests">{keys.tests.filter((t) => t.group === g).map((t) => { const r = tested[t.id]; return <div key={t.id} className="test">
          <button onClick={() => void test(t.id)} disabled={r === "…"}>{r === "…" ? "Testing…" : `Test ${t.id}`}</button>
          {r && r !== "…" && <span className={r.ok ? "ok small" : "error small"}>{r.ok ? "✓" : "✗"} {r.detail} {r.ms ? `(${(r.ms / 1000).toFixed(1)} s)` : ""}</span>}</div>; })}</div>
        </div>)}
        <button className="primary" disabled={!keys.storeReady || !Object.keys(edits).length} onClick={() => void saveKeys()}>Save keys</button>
      </section>}

      {tab === "jobs" && settings && <section>
        <p className="muted small">For each job, the provider tried first. If it is busy, out of budget or has no key, the next one answers.</p>
        {JOBS.map(([job, label]) => <div key={job} className="row admin-job"><strong>{label}</strong>
          {[0, 1].map((i) => <select key={i} value={settings.roles[job]?.[i] ?? ""} aria-label={`${label}: choice ${i + 1}`} onChange={(e) => {
            const list = [...(settings.roles[job] ?? [])]; list[i] = e.target.value;
            void saveSettings({ roles: { ...settings.roles, [job]: list.filter(Boolean) } });
          }}><option value="">{i ? "then: usual order" : "usual order"}</option>{providerNames.map((n) => <option key={n}>{n}</option>)}</select>)}
        </div>)}
      </section>}

      {tab === "prices" && settings && <PriceEditor settings={settings} onSave={(p, m) => void saveSettings({ prices: p, markup: m })} />}
    </main>
  );
}

function PriceEditor({ settings, onSave }: { settings: Settings; onSave(p: Prices, markup: number): void }) {
  const [rows, setRows] = useState(Object.entries(settings.prices).map(([m, [i, o]]) => [m, String(i), String(o)])), [markup, setMarkup] = useState(String(settings.markup));
  const set = (r: number, c: number, v: string) => setRows(rows.map((x, i) => (i === r ? x.map((y, j) => (j === c ? v : y)) : x)));
  return <section>
    <p className="muted small">USD per million tokens (input, output). Video models: USD per second of clip; voices: USD per million characters (first number). Defaults were checked in December 2026; confirm them on each vendor's pricing page before quoting customers.</p>
    <table className="admin-table"><thead><tr><th>Model id</th><th>Input $/1M</th><th>Output $/1M</th><th /></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}><td><input value={r[0]} onChange={(e) => set(i, 0, e.target.value)} aria-label="Model id" /></td>
        <td><input type="number" min={0} step="0.01" value={r[1]} onChange={(e) => set(i, 1, e.target.value)} aria-label="Input price" /></td>
        <td><input type="number" min={0} step="0.01" value={r[2]} onChange={(e) => set(i, 2, e.target.value)} aria-label="Output price" /></td>
        <td><button onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button></td></tr>)}</tbody></table>
    <div className="row"><button onClick={() => setRows([...rows, ["", "0", "0"]])}>+ Model</button>
      <label>Markup × <input type="number" min={1} max={20} step="0.1" value={markup} onChange={(e) => setMarkup(e.target.value)} aria-label="Markup" /></label>
      <button className="primary" onClick={() => onSave(Object.fromEntries(rows.filter((r) => r[0].trim()).map((r) => [r[0].trim(), [Number(r[1]), Number(r[2])]])), Number(markup))}>Save prices</button></div>
  </section>;
}
