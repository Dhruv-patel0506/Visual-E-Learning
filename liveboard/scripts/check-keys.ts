// Checks every configured key for free (lists models and voices; nothing is generated) and prints what is ready.
// Run on the server after adding keys:  npm run check-keys
import { join } from "node:path";
import { config } from "../server/config.ts";
import { KeyStore } from "../server/admin.ts";
import { testService, TESTS } from "../server/keytest.ts";

let stored: Record<string, string> = {};
try { stored = new KeyStore(join(config.dataDir, "keys.enc"), config.keysSecret).load(); } catch { console.error("keys.enc could not be read (KEYS_SECRET changed?): checking environment keys only"); }
const keys = { ...process.env, ...stored };
let bad = 0;
for (const t of TESTS) {
  const r = await testService(t.id, keys);
  if (/^No .*key|^Set both|^Veo uses/.test(r.detail)) { console.log(`  -  ${t.group.padEnd(9)} ${t.id.padEnd(11)} not set`); continue; }
  if (!r.ok) bad++;
  console.log(`  ${r.ok ? "OK" : "!!"} ${t.group.padEnd(9)} ${t.id.padEnd(11)} ${r.detail}`);
}
process.exit(bad ? 1 : 0);
