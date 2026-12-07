// The Live Tutor makes drawings, 3D models and videos side by side: never more than n at once, and a failure never
// blocks the queue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../web/src/pool.ts";

test("at most n jobs run at once; a failed one frees its slot", async () => {
  const run = pool(2), done: number[] = [];
  let live = 0, most = 0;
  const all = [0, 1, 2, 3, 4].map((i) => new Promise<void>((ok) => run(async () => {
    live++; most = Math.max(most, live);
    await new Promise((r) => setTimeout(r, 10));
    live--; done.push(i); ok();
    if (i === 1) throw new Error("the AI was busy");
  })));
  await Promise.all(all);
  assert.equal(most, 2);
  assert.deepEqual(done.sort(), [0, 1, 2, 3, 4]);
});
