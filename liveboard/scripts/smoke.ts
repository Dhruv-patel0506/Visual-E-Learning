// Post-deploy smoke test for an institutions-mode deployment: health, seat-key lesson start, a SQL lab run, the
// shared library, ending the lesson. No AI key needed and nothing is left running.
//   SMOKE_URL=https://liveboard.example.edu SMOKE_SEAT=lbs_... npm run smoke
const base = (process.env.SMOKE_URL ?? "http://localhost:8080").replace(/\/$/, ""), seat = process.env.SMOKE_SEAT ?? "";
const step = (ok: boolean, what: string, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `: ${detail}` : ""}`);
  if (!ok) process.exit(1);
};
const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

const health = await (await fetch(`${base}/api/health`)).json();
step(health.institutions === true, "health: institutions mode on", `AI providers configured: ${health.ai.filter((p: { configured: boolean }) => p.configured).map((p: { name: string }) => p.name).join(", ") || "none"}`);
step((await post("/api/sessions", { consent: true })).status === 401, "lesson start without a seat key is refused");
const started = await post("/api/sessions", { subject: "Smoke test", minutes: 5, consent: true }, { authorization: `Bearer ${seat}` });
step(started.status === 201, "lesson starts with the seat key", started.status === 201 ? "" : `HTTP ${started.status} (set SMOKE_SEAT)`);
const { session, teacherKey } = await started.json();
try {
  const lab = await (await post("/api/labs/sql", { lab: "sq/select", query: "SELECT 1 AS ok;", session: session.id })).json();
  step(lab.ok === true && lab.results?.[0]?.rows?.[0]?.[0] === "1", "SQL lab runs in the sandbox", lab.error ?? "");
  const hostile = await (await post("/api/labs/sql", { lab: "sq/select", query: "ATTACH DATABASE '/tmp/x' AS x;", session: session.id })).json();
  step(hostile.ok === false, "sandbox blocks ATTACH");
  const lib = await fetch(`${base}/api/sessions/${session.id}/library`, { headers: { "x-teacher-key": teacherKey } });
  step(lib.status === 200, "institution library reachable");
} finally {
  const end = await post(`/api/sessions/${session.id}/end`, {}, { "x-teacher-key": teacherKey });
  step(end.status === 200, "lesson ended");
}
