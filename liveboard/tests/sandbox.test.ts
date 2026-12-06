// SQL labs: real course labs run and are checked against the course answer; hostile queries are stopped safely.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { customLab, loadLabs, SqlSandbox } from "../server/sandbox.ts";

test("SQL labs: reference answers match, edits run on fresh data, hostile queries are contained", async () => {
  const labs = await loadLabs(), box = new SqlSandbox(4, 6000);
  assert.ok(labs.size >= 35, `labs from every SQL walkthrough (${labs.size})`);
  const rank = labs.get("sq/rank")!;

  const same = await box.run(rank, rank.reference);
  assert.equal(same.ok, true); assert.equal(same.matchesReference, true);
  assert.deepEqual(same.results!.at(-1)!.rows[0], ["Electronics", "Laptop", "900.0"]);

  const other = await box.run(rank, "SELECT name FROM products ORDER BY price LIMIT 2");
  assert.deepEqual([other.ok, other.matchesReference, other.results![0].rows], [true, false, [["Pen"], ["Notebook"]]]);

  // Each run starts from the seeded data: a DELETE in one run is gone in the next.
  assert.deepEqual((await box.run(rank, "DELETE FROM products; SELECT count(*) AS n FROM products;")).results![0].rows, [["0"]]);
  assert.deepEqual((await box.run(rank, "SELECT count(*) AS n FROM products")).results![0].rows, [["6"]]);

  const err = await box.run(rank, "SELECT nope FROM products");
  assert.deepEqual([err.ok, err.error], [false, "no such column: nope"]);

  const file = `/tmp/lb-lab-${process.pid}.db`;
  for (const [q, why] of [
    ["WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) FROM n", /too long/],
    [`ATTACH DATABASE '${file}' AS x`, /not allowed|too many attached/],
    [`VACUUM INTO '${file}'`, /.+/],
    ["PRAGMA writable_schema = 1", /not allowed/],
    ["SELECT load_extension('/lib/x.so')", /not allowed|not authorized/],
    ["SELECT zeroblob(900000000)", /.+/],
  ] as [string, RegExp][]) {
    const r = await box.run(rank, q);
    assert.equal(r.ok, false, q); assert.match(r.error!, why, q);
  }
  assert.equal(existsSync(file), false, "no file was written");
  assert.equal((await box.run(rank, "PRAGMA table_info(products)")).ok, true, "read-only schema lookups are allowed");

  const big = await box.run(rank, "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 1000) SELECT x FROM n");
  assert.deepEqual([big.results![0].rows.length, big.results![0].truncated], [200, true]);
  assert.match((await box.run(rank, "x".repeat(5001))).error!, /too long/);
  assert.match((await box.run(rank, "SELECT 1;".repeat(21))).error!, /at most 20 statements/);

  // Busy: more concurrent runs than slots are refused (503), not queued without limit.
  const one = new SqlSandbox(1, 6000);
  const results = await Promise.allSettled([one.run(rank, "SELECT 1"), one.run(rank, "SELECT 2")]);
  assert.equal(results.filter((r) => r.status === "rejected" && (r.reason as { status?: number }).status === 503).length, 1);
});

test("AI-written labs: setup runs locked down too, and verify needs rows", async () => {
  const sb = new SqlSandbox(2);
  const good = customLab({ setup: "CREATE TABLE t (n INT); INSERT INTO t VALUES (1), (2);", solution: "SELECT n FROM t ORDER BY n;" })!;
  assert.equal(await sb.verify(good), "");
  assert.equal((await sb.run(good, "SELECT n FROM t ORDER BY n")).matchesReference, true);
  assert.equal(await sb.verify(customLab({ setup: "CREATE TABLE t (n INT);", solution: "SELECT n FROM t" })!), "the solution returned no rows");
  assert.match(await sb.verify(customLab({ setup: "ATTACH DATABASE '/tmp/x.db' AS x;", solution: "SELECT 1" })!), /not allowed/);
  assert.match(await sb.verify(customLab({ setup: "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT count(*) FROM c;", solution: "SELECT 1" })!), /too long/);
  assert.equal(customLab({ setup: "", solution: "SELECT 1" }), null);
  assert.equal(customLab("nope"), null);
});
