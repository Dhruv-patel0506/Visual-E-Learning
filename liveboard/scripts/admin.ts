// Institution admin (needs DATABASE_URL). Seat tokens are printed once, when issued; only their hash is stored.
//   npm run admin -- institution:create <slug> "<name>" <pilot|department|campus_enterprise> <maxSeats> <monthlyTokenQuota>
//   npm run admin -- seat:issue <slug> "<label>"      npm run admin -- seat:revoke <seatId>
//   npm run admin -- suspend <slug>                   npm run admin -- activate <slug>
//   npm run admin -- usage
import { TIERS, Tenants, type Tier } from "../server/tenants.ts";

const [cmd, ...a] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!url) { console.error("Set DATABASE_URL (in .env or the environment)."); process.exit(1); }
const fail = (m: string) => { console.error(m); process.exitCode = 1; };
const t = await Tenants.connect(url);
try {
  if (cmd === "institution:create") {
    const [slug, name, tier, seats, quota] = a;
    if (!TIERS.includes(tier as Tier) || !(Number(seats) > 0) || !(Number(quota) >= 0)) fail(`usage: institution:create <slug> <name> <${TIERS.join("|")}> <maxSeats> <monthlyTokenQuota>`);
    else console.log("institution id:", await t.createInstitution({ slug, name, tier: tier as Tier, maxSeats: Number(seats), monthlyTokenQuota: Number(quota) }));
  } else if (cmd === "seat:issue") {
    const r = await t.issueSeat(a[0] ?? "", a[1] || "seat");
    if (typeof r === "string") fail(r); else console.log(`seat id: ${r.seatId}\nseat key (shown once, give it to the instructor): ${r.token}`);
  } else if (cmd === "seat:revoke") {
    if (!/^[0-9a-f-]{36}$/.test(a[0] ?? "")) fail("usage: seat:revoke <seatId>");
    else if (!(await t.revokeSeat(a[0]))) fail("no active seat with that id");
    else console.log("revoked");
  } else if (cmd === "suspend" || cmd === "activate") {
    if (!(await t.setActive(a[0] ?? "", cmd === "activate"))) fail(`no institution "${a[0]}"`); else console.log(cmd === "activate" ? "active" : "suspended");
  } else if (cmd === "usage") console.table(await t.report());
  else fail("commands: institution:create, seat:issue, seat:revoke, suspend, activate, usage");
} finally { await t.close(); }
