// Runs the learner's Python for real, in a Web Worker (Pyodide = CPython compiled to WebAssembly), and records every
// line it executes: the line, the function, the variables at that moment and what it printed. Nothing leaves the
// browser: no network, no files, no server. The page kills this worker if a run takes too long (an endless loop).
// Pyodide's core is served by our own server; packages such as numpy or pandas load from the Pyodide CDN on demand.
const VERSION = "0.29.5", CORE = `${self.location.origin}/pyodide/${VERSION}/`, PACKAGES = `https://cdn.jsdelivr.net/pyodide/v${VERSION}/full/`;

// The tracer. Values are shown with repr(), cut to 40 characters; modules, functions and classes are left out.
// After MAX_STEPS lines it stops recording but lets the program finish (the page's timeout still applies).
const TRACER = `
import sys, io, json, types, traceback
def _lb_run(src, stdin_text, max_steps):
    steps, out, sent, cut = [], io.StringIO(), [0], [False]
    feed = iter(stdin_text.splitlines())
    def _input(prompt=""):
        out.write(str(prompt))
        try: v = next(feed)
        except StopIteration: raise EOFError("the program asked for input: add lines in the Input box")
        out.write(v + "\\n"); return v
    def show(v):
        try: r = repr(v)
        except Exception: r = "?"
        return r if len(r) <= 40 else r[:37] + "..."
    def scope(f):
        skip = (types.ModuleType, types.FunctionType, types.BuiltinFunctionType, type)
        vs = {k: show(v) for k, v in f.f_locals.items() if not k.startswith("_") and not isinstance(v, skip) and len(k) <= 24}
        return dict(list(vs.items())[:12])
    def fresh():
        o = out.getvalue(); new = o[sent[0]:]; sent[0] = len(o); return new[:2000]
    def tracer(f, event, arg):
        if f.f_code.co_filename != "<your code>": return None
        if event == "line":
            if len(steps) >= max_steps:
                cut[0] = True; sys.settrace(None); return None
            steps.append({"line": f.f_lineno, "fn": f.f_code.co_name, "vars": scope(f), "out": fresh()})
        return tracer
    g = {"__name__": "__main__", "input": _input}
    error = None
    old = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = out
    try:
        code = compile(src, "<your code>", "exec")
        sys.settrace(tracer)
        exec(code, g)
    except BaseException as e:
        tb = [t for t in traceback.extract_tb(e.__traceback__) if t.filename == "<your code>"]
        line = tb[-1].lineno if tb else getattr(e, "lineno", None)
        error = {"type": type(e).__name__, "message": str(e)[:300], "line": line}
    finally:
        sys.settrace(None)
        sys.stdout, sys.stderr = old
    last = steps[-1]["line"] if steps else 1
    steps.append({"line": (error or {}).get("line") or last, "fn": "<end>", "vars": {k: show(v) for k, v in list(g.items())[:40] if not k.startswith("_") and k != "input" and not isinstance(v, (types.ModuleType, types.FunctionType, type))}, "out": fresh()})
    steps[-1]["vars"] = dict(list(steps[-1]["vars"].items())[:12])
    return json.dumps({"steps": steps, "stdout": out.getvalue()[:4000], "error": error, "truncated": cut[0]})
`;

interface Py { runPython(code: string): unknown; runPythonAsync(code: string): Promise<unknown>; globals: { get(k: string): (...a: unknown[]) => string }; loadPackagesFromImports(code: string): Promise<unknown>; version: string }
let py: Promise<Py> | null = null;

self.onmessage = async (ev: MessageEvent<{ code: string; stdin: string; maxSteps: number }>) => {
  try {
    if (!py) py = (async () => {
      const { loadPyodide } = await import(/* @vite-ignore */ `${CORE}pyodide.mjs`);
      const p = await loadPyodide({ indexURL: CORE, packageBaseUrl: PACKAGES }) as Py;
      p.runPython(TRACER);
      return p;
    })();
    const p = await py;
    postMessage({ phase: "running", version: p.version });
    try { await p.loadPackagesFromImports(ev.data.code); } catch { /* an unknown import fails in the run itself, with a clear error */ }
    const out = p.globals.get("_lb_run")(ev.data.code, ev.data.stdin, ev.data.maxSteps);
    postMessage({ phase: "done", result: JSON.parse(out), version: p.version });
  } catch (e) {
    py = null; // a failed load can be tried again
    postMessage({ phase: "failed", error: (e as Error).message ?? String(e) });
  }
};
