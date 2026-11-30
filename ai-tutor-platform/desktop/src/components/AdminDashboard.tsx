// Admin: institute quotas, usage & cost by model, cache hit rate, model toggles, cache backup/clone.
import { useCallback, useEffect, useState } from "react";
import type { Api } from "../api";

interface Institute { id: string; name: string; active: boolean; monthly_budget_usd: number; month_spend_usd: number; timezone: string }
interface Usage {
  answers: number; cache_hits: number; cache_hit_rate: number | null; total_cost_usd: number; unpriced_calls: number;
  by_model: { task: string; model: string; calls: number; input_tokens: number; cached_input_tokens: number; output_tokens: number; cost_usd: number; unpriced_calls: number }[];
  cache: { entries: number; replays: number };
}
interface ModelRow { task: string; model: string; default: string; enabled: boolean }
interface Verify { task: string; model: string; known_to_litellm: boolean; key_present: boolean; live: boolean | null; error: string }

interface Props { api: Api; onClose: () => void }

export default function AdminDashboard({ api, onClose }: Props) {
  const [insts, setInsts] = useState<Institute[]>([]);
  const [inst, setInst] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [verify, setVerify] = useState<Verify[]>([]);
  const [msg, setMsg] = useState("");
  const [newName, setNewName] = useState("");

  const run = useCallback(async (fn: () => Promise<void>) => {
    setMsg("");
    try { await fn(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  }, []);
  const refresh = useCallback(() => run(async () => {
    setInsts(await api.get<Institute[]>("/admin/institutes"));
    setModels(await api.get<ModelRow[]>("/admin/models"));
    setUsage(await api.get<Usage>(`/admin/usage${inst ? `?institute_id=${inst}` : ""}`));
  }), [api, inst, run]);
  useEffect(() => { void refresh(); }, [refresh]);

  const saveBudget = (i: Institute, v: string) => run(async () => {
    await api.patch(`/admin/institutes/${i.id}`, { monthly_budget_usd: Number(v) });
    await refresh();
  });
  const toggleInst = (i: Institute) => run(async () => { await api.patch(`/admin/institutes/${i.id}`, { active: !i.active }); await refresh(); });
  const saveModel = (m: ModelRow, patch: Partial<ModelRow>) => run(async () => {
    await api.put(`/admin/models/${m.task}`, { model: patch.model ?? m.model, enabled: patch.enabled ?? m.enabled });
    await refresh();
  });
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

        <h3>Model routing</h3>
        <table><thead><tr><th>Task</th><th>Model</th><th>On</th></tr></thead><tbody>
          {models.map((m) => <tr key={m.task}><td>{m.task}</td>
            <td><input defaultValue={m.model} onBlur={(e) => e.target.value !== m.model && void saveModel(m, { model: e.target.value })} /></td>
            <td><input type="checkbox" checked={m.enabled} onChange={(e) => void saveModel(m, { enabled: e.target.checked })} /></td></tr>)}
        </tbody></table>
        <div className="row">
          <button className="btn ghost" onClick={() => void run(async () => setVerify(await api.post<Verify[]>("/admin/models/verify")))}>Check models</button>
          <button className="btn ghost" onClick={() => void run(async () => setVerify(await api.post<Verify[]>("/admin/models/verify?live=true")))}>Live check (tiny cost)</button>
        </div>
        {verify.map((v) => <p key={v.task} className="muted">{v.task}: {v.model} — {v.known_to_litellm ? "known" : "unknown to LiteLLM"},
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
