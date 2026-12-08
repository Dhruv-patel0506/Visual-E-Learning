import type { LessonT } from "../../shared/lessonSchema.js";

const CODE = `import { readFile } from "node:fs";

console.log("1 sync start");
readFile(import.meta.filename, () => {
  // Inside an I/O callback, the check phase (setImmediate) always runs
  // before the next timers phase (setTimeout 0).
  setTimeout(() => console.log("6 timeout (timers phase)"), 0);
  setImmediate(() => console.log("5 immediate (check phase)"));
  Promise.resolve().then(() => console.log("4 promise (microtask)"));
  process.nextTick(() => console.log("3 nextTick (runs first)"));
});
console.log("2 sync end");`;

const OUT = `1 sync start
2 sync end
3 nextTick (runs first)
4 promise (microtask)
5 immediate (check phase)
6 timeout (timers phase)`;

export const lesson: LessonT = {
  id: "node-event-loop",
  curriculum: "nodejs",
  course: "node-core",
  module: "Runtime",
  title: "The event loop: phases, microtasks, nextTick",
  level: "intermediate",
  minutes: 55,
  objectives: [
    "Name the six libuv event-loop phases in order and what runs in each",
    "Predict the order of sync code, nextTick, promises, setImmediate and setTimeout",
    "Explain why one slow synchronous function freezes every request on the server",
    "Know which operations go to the libuv thread pool and its default size",
  ],
  prerequisites: ["Promises and async/await"],
  market: {
    then: {
      period: "2009–2015",
      headline: "One thread handling thousands of connections was radical",
      detail: "Ryan Dahl introduced Node.js in 2009: Chrome's V8 engine plus an event loop (later libuv). Servers like Apache usually used a thread or process per connection; Node served thousands of idle connections on one thread, ideal for chat and real-time apps.",
    },
    now: {
      period: "Today",
      headline: "Node runs much of the web's backend tooling and APIs",
      detail: "Node.js ships even-numbered LTS lines every year (22 and 24 were the active LTS lines as of late 2025). Deno and Bun compete on speed and tooling, but they keep the same event-loop model, so this mental model applies to all three.",
    },
    why_it_matters: "Event-loop blocking is one of the most common causes of Node.js latency spikes in production. Engineers who can read the loop fix 'random' slowness in minutes instead of days.",
    sources: [
      { label: "Node.js docs: The Node.js Event Loop", as_of: "2025" },
      { label: "Node.js release schedule (LTS lines)", as_of: "late 2025" },
      { label: "Example verified on Node.js 22", as_of: "this lesson" },
    ],
  },
  segments: [
    {
      kind: "hook",
      title: "One CSV export that froze a whole API",
      story: "A food-delivery API responds in 40 ms, until an admin exports a large orders CSV. For four seconds every rider and every customer request hangs. No CPU alarm fired, and nothing crashed. The cause is a synchronous loop sitting on Node's single JavaScript thread.",
      stats: [
        { value: "1", label: "JavaScript thread per Node process" },
        { value: "6", label: "event-loop phases in libuv" },
        { value: "4", label: "default thread-pool size (UV_THREADPOOL_SIZE)" },
      ],
      narration: ["An API that's fast all day freezes for four seconds whenever someone exports a CSV.", "To understand why, you need to see the event loop."],
    },
    {
      kind: "concept",
      title: "The loop, phase by phase",
      visual: "cycle",
      points: [
        { head: "timers", body: "Callbacks from setTimeout and setInterval whose time has passed." },
        { head: "pending callbacks", body: "Some system I/O callbacks deferred from the previous iteration (e.g. TCP errors)." },
        { head: "idle, prepare", body: "Internal use only." },
        { head: "poll", body: "Waits for new I/O and runs I/O callbacks (fs, network). The loop spends most of its time here." },
        { head: "check", body: "setImmediate callbacks, always right after poll." },
        { head: "close callbacks", body: "e.g. socket.on('close')." },
        { head: "Between every callback: microtasks", body: "process.nextTick queue first, then promise reactions. They run to completion before the loop moves on." },
      ],
      narration: ["The loop goes round six phases: timers, pending callbacks, idle and prepare, poll, check and close.", "And between every single callback, Node drains two queues: nextTick first, then promises."],
    },
    {
      kind: "code",
      title: "Predict the order",
      language: "javascript",
      code: CODE,
      walkthrough: [
        { lines: [3, 12], explain: "Synchronous code runs to completion first: '1 sync start' then '2 sync end'. readFile only registers a callback; the file is read by libuv." },
        { lines: [4], explain: "When the read completes, its callback runs in the poll phase." },
        { lines: [10], explain: "nextTick callbacks run immediately after the current callback, before promise microtasks." },
        { lines: [9], explain: "Promise reactions run next, still before the loop continues." },
        { lines: [8], explain: "After poll comes check, so setImmediate fires before going round to timers." },
        { lines: [7], explain: "setTimeout(…, 0) waits for the next timers phase, so it runs last. (At the top level of a script, the timeout vs immediate order is not guaranteed.)" },
      ],
      output: OUT,
      verified: true,
      narration: ["Sync lines first.", "Then, inside the I/O callback: nextTick, then the promise.", "Check phase runs setImmediate, and the timer waits for the next lap."],
    },
    {
      kind: "system",
      title: "Where work actually happens",
      nodes: [
        { id: "req", label: "Incoming requests", role: "actor", x: 8, y: 50 },
        { id: "loop", label: "Event loop (JS thread)", role: "process", x: 38, y: 50 },
        { id: "pool", label: "libuv thread pool (4)", role: "service", x: 70, y: 22 },
        { id: "os", label: "OS async I/O (epoll/kqueue/IOCP)", role: "external", x: 70, y: 78 },
        { id: "db", label: "Database / disk", role: "store", x: 93, y: 50 },
      ],
      edges: [
        { from: "req", to: "loop", label: "callbacks" }, { from: "loop", to: "os", label: "network I/O" }, { from: "loop", to: "pool", label: "fs, dns.lookup, crypto, zlib" },
        { from: "pool", to: "db" }, { from: "os", to: "db" },
      ],
      steps: [
        { focus: ["req", "loop"], explain: "All JavaScript runs on one thread. Each callback must finish before the next one starts." },
        { focus: ["loop", "os"], explain: "Network sockets use the OS's async notification APIs, with no threads needed." },
        { focus: ["loop", "pool"], explain: "File system, dns.lookup, crypto and zlib use the libuv pool of 4 threads by default." },
        { focus: ["loop"], explain: "A CPU-heavy loop in JavaScript (like building a giant CSV string) blocks everything. Move it to a worker thread or stream it." },
      ],
      narration: ["Here's the full picture.", "Network I/O goes to the operating system and some work to a small thread pool, but your JavaScript always runs on one thread.", "Block it, and every request waits."],
    },
    {
      kind: "overlay3d",
      title: "The loop as a stack of phases",
      why_3d: "The loop is a cycle with queues stacked between phases; seeing it as a structure makes the ordering easier to remember.",
      brief:
        "Visualize one iteration of the Node.js (libuv) event loop as a vertical stack of its six phases: timers, pending callbacks, idle/prepare, poll, check, close callbacks. Show a flow lapping through the phases, and a separate microtask block (process.nextTick queue, then promise queue) that drains completely after every callback. Step 1: the phases in order, poll waits for I/O. Step 2: microtasks drain after each callback, nextTick first.",
      narration: ["Here's the loop as a stack of phases.", "And between every callback, the microtask queues drain completely, nextTick first."],
    },
    {
      kind: "recap",
      title: "Rules to remember",
      points: ["Sync code → nextTick → promises → next phase", "setImmediate runs in check, right after poll", "Inside I/O callbacks, setImmediate beats setTimeout(0)", "Never run CPU-heavy work on the main thread: stream it, chunk it, or use worker_threads"],
      next_up: "libuv and the thread pool",
      narration: ["Keep the order in your head: sync, nextTick, promises, then phases.", "Next: the thread pool, and why four threads can become your bottleneck."],
    },
  ],
  terms: [
    { term: "Event loop", short: "Node's scheduler that runs callbacks when work is ready.", deep: "Implemented by libuv. It repeatedly visits phases (timers, pending, idle/prepare, poll, check, close), running queued callbacks in each. It exits when nothing is left to wait for.", example: "An HTTP server keeps the loop alive because its listening socket is still open." },
    { term: "libuv", short: "The C library under Node that provides the loop, async I/O and the thread pool.", deep: "Uses epoll (Linux), kqueue (macOS) or IOCP (Windows) for network I/O, and a worker thread pool for operations that have no good async OS API, such as many file-system calls.", example: "fs.readFile is executed on a libuv pool thread; its callback returns to the JS thread." },
    { term: "Microtask", short: "A job that runs right after the current operation, before the loop continues.", deep: "Promise reactions (then/catch/await continuations) and queueMicrotask. Node drains the nextTick queue first, then the promise microtask queue, after each callback.", example: "await inside a request handler resumes as a microtask.", misconception: "A promise resolving immediately doesn't make its .then synchronous; it still runs after the current code finishes." },
    { term: "process.nextTick", short: "Queue a callback to run before any promise microtask.", deep: "A Node-specific queue with the highest priority. If it keeps scheduling itself recursively, it can starve I/O. Node's docs recommend queueMicrotask or setImmediate for most code.", example: "Libraries use it to emit an event after the constructor returns." },
    { term: "setImmediate vs setTimeout(fn, 0)", short: "Check phase vs timers phase.", deep: "Inside an I/O callback, setImmediate always runs first because check follows poll. In the main module their order depends on process timing and is not guaranteed.", example: "Our verified output shows immediate (5) before timeout (6)." },
    { term: "Blocking the event loop", short: "Running long synchronous work on the JS thread.", deep: "JSON.parse of huge payloads, synchronous crypto, big regex backtracking or tight loops stop all other callbacks. Fixes: stream the data, chunk the work with setImmediate, or move it to worker_threads.", example: "Building a 200 MB CSV string in one loop freezes the API for seconds." },
  ],
  api: [
    {
      name: "setImmediate",
      signature: "setImmediate(callback[, ...args])",
      summary: "Schedule callback to run in the check phase of the current or next loop iteration.",
      params: [
        { name: "callback", type: "Function", default: "required", desc: "Function to call." },
        { name: "...args", type: "any", default: "none", desc: "Arguments passed to the callback." },
      ],
      returns: "Immediate object (pass to clearImmediate to cancel).",
      example: "setImmediate((x) => console.log('check', x), 42);",
      output: "check 42",
      notes: ["Promise-based version: import { setImmediate } from 'node:timers/promises'."],
    },
    {
      name: "process.nextTick",
      signature: "process.nextTick(callback[, ...args])",
      summary: "Add callback to the next-tick queue, drained before promise microtasks.",
      params: [
        { name: "callback", type: "Function", default: "required", desc: "Function to call." },
        { name: "...args", type: "any", default: "none", desc: "Arguments passed to the callback." },
      ],
      returns: "undefined",
      example: "process.nextTick(() => console.log('tick')); Promise.resolve().then(() => console.log('promise'));",
      output: "tick\npromise",
      notes: ["In ES modules the main module itself runs as an async job, so top-level ordering vs promises can differ from CommonJS. Test inside callbacks."],
    },
  ],
  practice: [
    { type: "predict", id: "q1", prompt: "Predict the output (CommonJS or inside a callback).", code: "setTimeout(() => console.log('A'), 0);\nPromise.resolve().then(() => console.log('B'));\nprocess.nextTick(() => console.log('C'));\nconsole.log('D');", answer: "D\nC\nB\nA", explain: "Sync, then nextTick, then promises; the timer waits for the timers phase." },
    { type: "mcq", id: "q2", prompt: "Which of these runs on the libuv thread pool by default?", options: ["An HTTP request to an API", "crypto.pbkdf2", "setTimeout", "Promise.then"], answer: 1, explain: "pbkdf2 (like fs, dns.lookup and zlib) uses the pool; network sockets use OS async I/O." },
    { type: "short", id: "q3", prompt: "Your API stalls for seconds during CSV exports. Give two fixes.", model_answer: "Stream the CSV row by row (a Readable stream piped to the response) instead of building one string; or move generation to worker_threads or a background job queue.", rubric: ["Identifies a blocked event loop", "Proposes streaming or chunking", "Proposes worker threads or a job queue"] },
    { type: "task", id: "q4", prompt: "Write a function that sums 1..N without blocking the loop for more than ~10 ms at a time.", hints: ["Process in chunks", "Yield with setImmediate between chunks"], solution: "function sumAsync(n, cb, i = 1, acc = 0) {\n  const end = Math.min(n, i + 1_000_000);\n  for (; i <= end; i++) acc += i;\n  if (i > n) return cb(acc);\n  setImmediate(() => sumAsync(n, cb, i, acc));\n}" },
  ],
};
