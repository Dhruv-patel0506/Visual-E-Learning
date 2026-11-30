// Admin: institute quotas, usage & cost by model, cache hit rate, model toggles, cache backup/clone.
import { useCallback, useEffect, useState } from "react";
import type { Api } from "../api";

interface Institute { id: string; name: string; active: boolean; monthly_budget_usd: number; month_spend_usd: number; timezone: string }
interface Usage {
  answers: number; cache_hits: number; cache_hit_rate: number | null; total_cost_usd: number; unpriced_calls: number;
  by_model: { task: string; model: string; calls: number; input_tokens: number; cached_input_tokens: number; output_tokens: number; cost_usd: number; unpriced_calls: number }[];
  cache: { entries: number; replays: number };
}
interface ModelRow { task: string; model: string; default: string; enabled: boolean; priced: boolean; key_present: boolean;
  price_input: number | null; price_output: number | null; price_cached_input: number | null; price_per_call: number | null }
interface Verify { task: string; model: string; priced: boolean; key_present: boolean; live: boolean | null; error: string }
interface Person { id: string; email: string; role: string; active: boolean }
interface ProviderRow { name: string; kind: string; api_base: string; has_key: boolean; key_hint: string; updated_at: string | null }
const TASK_LABEL: Record<string, string> = {
  tutor: "Live tutor (teaching)", visual: "2D/3D overlay drawing", vision: "Screen understanding", course: "Course builder",
  tts: "Narration voice", stt: "Speech to text", embed: "Search & cache embeddings",
};
const num = (v: string) => (v.trim() === "" ? null : Number(v));

interface Props { api: Api; onClose: () => void }

export default function AdminDashboard({ api, onClose }: Props) {
  const [insts, setInsts] = useState<Institute[]>([]);
  const [inst, setInst] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [verify, setVerify] = useState<Verify[]>([]);
  const [msg, setMsg] = useState("");
  const [newName, setNewName] = useState("");
  const [provs, setProvs] = useState<{ kinds: string[]; providers: ProviderRow[] }>({ kinds: [], providers: [] });
  const [pdraft, setPdraft] = useState({ name: "", kind: "anthropic", api_key: "", api_base: "" });
  const [people, setPeople] = useState<Person[]>([]);
  const [pform, setPform] = useState({ email: "", role: "teacher", password: "" });
  const [reset, setReset] = useState<{ id: string; pw: string } | null>(null);
  const [prices, setPrices] = useState<Record<string, { in: string; out: string; call: string }>>({});

  const run = useCallback(async (fn: () => Promise<void>) => {
    setMsg("");
    try { await fn(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  }, []);
  const refresh = useCallback(() => run(async () => {
    setInsts(await api.get<Institute[]>("/admin/institutes"));
    setModels(await api.get<ModelRow[]>("/admin/models"));
    setProvs(await api.get<{ kinds: string[]; providers: ProviderRow[] }>("/admin/providers"));
    setUsage(await api.get<Usage>(`/admin/usage${inst ? `?institute_id=${inst}` : ""}`));
    setPeople(inst ? await api.get<Person[]>(`/admin/users?institute_id=${inst}`) : []);
  }), [api, inst, run]);
  useEffect(() => { void refresh(); }, [refresh]);

  const saveBudget = (i: Institute, v: string) => run(async () => {
    await api.patch(`/admin/institutes/${i.id}`, { monthly_budget_usd: Number(v) });
    await refresh();
  });
  const toggleInst = (i: Institute) => run(async () => { await api.patch(`/admin/institutes/${i.id}`, { active: !i.active }); await refresh(); });
  const saveModel = (m: ModelRow, patch: Partial<ModelRow>) => run(async () => {
    const { task: _t, default: _d, priced: _p, key_present: _k, ...current } = m;
    await api.put(`/admin/models/${m.task}`, { ...current, ...patch });
    await refresh();
  });
  const saveProvider = () => run(async () => {
    const { name, kind, api_key, api_base } = pdraft;
    await api.put(`/admin/providers/${encodeURIComponent(name.trim().toLowerCase())}`,
      { kind, api_base: api_base.trim(), api_key: api_key.trim() || null });
    setPdraft({ name: "", kind: pdraft.kind, api_key: "", api_base: "" });
    setMsg(`Saved ${name}. Route a task to it below as "${name.trim().toLowerCase()}/<model-id>".`);
    await refresh();
  });
  const deleteProvider = (name: string) => run(async () => { await api.del(`/admin/providers/${name}`); await refresh(); });
  const exportCache = () => run(async () => {
    if (!inst) throw new Error("Choose an institute first");
    const data = await api.get<unknown>(`/admin/cache/export?institute_id=${inst}`);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    a.download = `visual-cache-${inst}.json`;
    a.click();
  });
  const importCache = (file: File) => run(async () => {
    if (!inst) throw new Error("Choose the institute to import into");
    const r = await api.post<{ imported: number }>(`/admin/cache/import?institute_id=${inst}`, JSON.parse(await file.text()));
    setMsg(`Imported ${r.imported} visuals`);
    await refresh();
  });

  return (
    <aside className="admin panel">
      <header><b>📊 Admin</b><button className="icon" onClick={onClose} aria-label="Close admin">✕</button></header>
      {msg && <div className="err">{msg}</div>}
      <div className="wb-body">
        <h3>Institutes & monthly AI budgets</h3>
        <table><thead><tr><th>Institute</th><th>Spend</th><th>Budget $</th><th>Budget month time zone</th><th /></tr></thead><tbody>
          {insts.map((i) => <tr key={i.id}>
            <td><button className="link" onClick={() => setInst(i.id)}>{i.name}</button></td>
            <td>${i.month_spend_usd.toFixed(2)}</td>
            <td><input type="number" min={0} defaultValue={i.monthly_budget_usd} onBlur={(e) => void saveBudget(i, e.target.value)} /></td>
            <td><input defaultValue={i.timezone} aria-label="Time zone" onBlur={(e) => e.target.value !== i.timezone
              && void run(async () => { await api.patch(`/admin/institutes/${i.id}`, { timezone: e.target.value }); await refresh(); })} /></td>
            <td><button className="btn ghost" onClick={() => void toggleInst(i)}>{i.active ? "Suspend" : "Activate"}</button></td>
          </tr>)}
        </tbody></table>
        <div className="row"><input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New institute name" />
          <button className="btn" onClick={() => void run(async () => { await api.post("/admin/institutes", { name: newName }); setNewName(""); await refresh(); })}>Add</button></div>

        <h3>People {inst ? `— ${insts.find((i) => i.id === inst)?.name ?? ""}` : ""}</h3>
        {!inst ? <p className="muted">Click an institute's name above to add its teachers and students.</p> : <>
          <table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>
            {people.map((u) => <tr key={u.id}><td>{u.email}</td>
              <td><select value={u.role} aria-label={`Role of ${u.email}`}
                onChange={(e) => void run(async () => { await api.patch(`/admin/users/${u.id}`, { role: e.target.value }); await refresh(); })}>
                <option value="teacher">teacher</option><option value="student">student</option></select></td>
              <td>{u.active ? "active" : "disabled"}</td>
              <td><button className="btn ghost" onClick={() => void run(async () => {
                  await api.patch(`/admin/users/${u.id}`, { active: !u.active }); await refresh(); })}>{u.active ? "Disable" : "Enable"}</button>
                {reset?.id === u.id ? <>
                  <input type="password" autoComplete="new-password" value={reset.pw} placeholder="new password (10+)"
                    aria-label={`New password for ${u.email}`} onChange={(e) => setReset({ id: u.id, pw: e.target.value })} />
                  <button className="btn" disabled={reset.pw.length < 10} onClick={() => void run(async () => {
                    await api.patch(`/admin/users/${u.id}`, { password: reset.pw }); setReset(null); setMsg(`Password changed for ${u.email}`);
                  })}>Save</button>
                </> : <button className="btn ghost" onClick={() => setReset({ id: u.id, pw: "" })}>Reset password</button>}</td></tr>)}
          </tbody></table>
          <div className="row">
            <input type="email" value={pform.email} onChange={(e) => setPform({ ...pform, email: e.target.value })} placeholder="email" aria-label="New person's email" />
            <select value={pform.role} onChange={(e) => setPform({ ...pform, role: e.target.value })} aria-label="New person's role">
              <option value="teacher">teacher</option><option value="student">student</option></select>
            <input type="password" autoComplete="new-password" value={pform.password} onChange={(e) => setPform({ ...pform, password: e.target.value })}
              placeholder="first password (10+ characters)" aria-label="First password" />
            <button className="btn" disabled={!pform.email || pform.password.length < 10} onClick={() => void run(async () => {
              await api.post("/admin/users", { ...pform, institute_id: inst });
              setMsg(`Added ${pform.email}. Give them the server address, their email and this password.`);
              setPform({ email: "", role: pform.role, password: "" });
              await refresh();
            })}>Add</button>
          </div>
        </>}

        <h3>Usage {inst ? `— ${insts.find((i) => i.id === inst)?.name ?? ""}` : "— all institutes"} (30 days)</h3>
        {usage && <>
          <div className="stats">
            <div><b>{usage.cache_hit_rate === null ? "—" : `${Math.round(usage.cache_hit_rate * 100)}%`}</b><span>cache hit rate</span></div>
            <div><b>{usage.answers}</b><span>answers</span></div>
            <div><b>${usage.total_cost_usd.toFixed(3)}</b><span>model cost</span></div>
            <div><b>{usage.cache.entries}</b><span>saved visuals ({usage.cache.replays} replays)</span></div>
          </div>
          {usage.unpriced_calls > 0 && <p className="muted">{usage.unpriced_calls} calls used models without a known price — add them to TUTOR_PRICE_OVERRIDES.</p>}
          <table><thead><tr><th>Task</th><th>Model</th><th>Calls</th><th>In (cached)</th><th>Out</th><th>$</th></tr></thead><tbody>
            {usage.by_model.map((r) => <tr key={r.task + r.model}><td>{r.task}</td><td>{r.model}</td><td>{r.calls}</td>
              <td>{r.input_tokens} ({r.cached_input_tokens})</td><td>{r.output_tokens}</td><td>{r.cost_usd.toFixed(4)}</td></tr>)}
          </tbody></table>
        </>}

        <h3>AI providers &amp; keys</h3>
        <p className="muted">Keys are encrypted on the server and never shown again (only their last 4 characters). A model id
          <code> name/model</code> is called with the key saved under <code>name</code>. For any OpenAI-compatible API (for
          example a 3D generation service) choose kind <b>openai</b> and set its base URL.</p>
        <p className="muted"><b>Gemini (default for every task):</b> name <code>gemini</code>, kind <b>gemini</b>, paste the key.
          If <b>Live check</b> fails with a Vertex AI key (starts with <code>AQ.</code>), set the base URL to
          <code> https://aiplatform.googleapis.com/v1/publishers/google</code>.</p>
        <table><thead><tr><th>Name</th><th>Kind</th><th>Key</th><th>Base URL</th><th /></tr></thead><tbody>
          {provs.providers.map((pv) => <tr key={pv.name}><td>{pv.name}</td><td>{pv.kind}</td>
            <td>{pv.has_key ? `••••${pv.key_hint}` : "none"}</td><td>{pv.api_base || "default"}</td>
            <td><button className="btn ghost" onClick={() => setPdraft({ name: pv.name, kind: pv.kind, api_key: "", api_base: pv.api_base })}>Edit</button>
              <button className="btn ghost" onClick={() => void deleteProvider(pv.name)}>Remove</button></td></tr>)}
        </tbody></table>
        <div className="row">
          <input value={pdraft.name} onChange={(e) => setPdraft({ ...pdraft, name: e.target.value })} placeholder="name, e.g. anthropic" aria-label="Provider name" />
          <select value={pdraft.kind} onChange={(e) => setPdraft({ ...pdraft, kind: e.target.value })} aria-label="Provider kind">
            {provs.kinds.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <input type="password" autoComplete="off" value={pdraft.api_key} onChange={(e) => setPdraft({ ...pdraft, api_key: e.target.value })}
            placeholder={provs.providers.some((p) => p.name === pdraft.name) ? "API key (blank = keep)" : "API key"} aria-label="API key" />
          <input value={pdraft.api_base} onChange={(e) => setPdraft({ ...pdraft, api_base: e.target.value })} placeholder="https://… (optional)" aria-label="Base URL" />
          <button className="btn" disabled={!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(pdraft.name.trim().toLowerCase())} onClick={() => void saveProvider()}>Save</button>
        </div>

        <h3>Model routing</h3>
        <p className="muted">Prices are USD per 1M tokens (or per call for audio). Enter them for models the system can't price,
          so institute budgets still count every call.</p>
        <table><thead><tr><th>Task</th><th>Model</th><th>$ in / out / per call</th><th>Status</th><th>On</th></tr></thead><tbody>
          {models.map((m) => <tr key={m.task}><td>{TASK_LABEL[m.task] ?? m.task}</td>
            <td><input defaultValue={m.model} aria-label={`${m.task} model`}
              onBlur={(e) => e.target.value !== m.model && void saveModel(m, { model: e.target.value })} /></td>
            <td className="prices">{(() => {
              const d = prices[m.task] ?? { in: String(m.price_input ?? ""), out: String(m.price_output ?? ""), call: String(m.price_per_call ?? "") };
              const set = (k: "in" | "out" | "call", v: string) => setPrices({ ...prices, [m.task]: { ...d, [k]: v } });
              const complete = d.call.trim() !== "" || (d.in.trim() !== "") === (d.out.trim() !== "");
              return <>
                <input value={d.in} onChange={(e) => set("in", e.target.value)} placeholder="in" aria-label={`${m.task} input price`} inputMode="decimal" />
                <input value={d.out} onChange={(e) => set("out", e.target.value)} placeholder="out" aria-label={`${m.task} output price`} inputMode="decimal" />
                <input value={d.call} onChange={(e) => set("call", e.target.value)} placeholder="call" aria-label={`${m.task} price per call`} inputMode="decimal" />
                {prices[m.task] && <button className="icon" disabled={!complete} title={complete ? "Save prices" : "Enter both in and out"}
                  onClick={() => void saveModel(m, { price_input: num(d.in), price_output: num(d.out), price_per_call: num(d.call) })
                    .then(() => setPrices(({ [m.task]: _done, ...rest }) => rest))}>✓</button>}
              </>;
            })()}</td>
            <td>{m.key_present ? "🔑" : <span title="No key: add one above">⚠ no key</span>} {m.priced ? "" : <span title="Enter a price">⚠ no price</span>}</td>
            <td><input type="checkbox" checked={m.enabled} onChange={(e) => void saveModel(m, { enabled: e.target.checked })} /></td></tr>)}
        </tbody></table>
        <div className="row">
          <button className="btn ghost" onClick={() => void run(async () => setVerify(await api.post<Verify[]>("/admin/models/verify")))}>Check models</button>
          <button className="btn ghost" onClick={() => void run(async () => setVerify(await api.post<Verify[]>("/admin/models/verify?live=true")))}>Live check (tiny cost)</button>
        </div>
        {verify.map((v) => <p key={v.task} className="muted">{TASK_LABEL[v.task] ?? v.task}: {v.model} — {v.priced ? "priced" : "no price"},
          key {v.key_present ? "present" : "missing"}{v.live === null ? "" : v.live ? ", live ✓" : `, live ✗ ${v.error}`}</p>)}

        <h3>Visual library backup / clone</h3>
        <div className="row">
          <button className="btn" onClick={() => void exportCache()}>Export</button>
          <label className="btn ghost">Import<input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && void importCache(e.target.files[0])} /></label>
        </div>
      </div>
    </aside>
  );
}
