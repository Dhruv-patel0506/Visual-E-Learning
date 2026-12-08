import { readFile } from "node:fs";

console.log("1 sync start");
readFile(import.meta.filename, () => {
  // Inside an I/O callback, the check phase (setImmediate) always runs
  // before the next timers phase (setTimeout 0).
  setTimeout(() => console.log("6 timeout (timers phase)"), 0);
  setImmediate(() => console.log("5 immediate (check phase)"));
  Promise.resolve().then(() => console.log("4 promise (microtask)"));
  process.nextTick(() => console.log("3 nextTick (runs first)"));
});
console.log("2 sync end");
