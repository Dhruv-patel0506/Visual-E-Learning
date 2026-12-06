"""SQL lab runner: one process per run, fresh in-memory SQLite each time (so every run starts from the lab's seeded
data, and nothing a student does survives). Reads {"setup", "query", "reference"} as JSON on stdin and prints one JSON
result. For course labs the setup and reference come from the course on the server and only "query" is untrusted; for
AI-written labs ("untrustedSetup": true) the setup and reference run under the same limits as the query.

Limits on the untrusted query: CPU time, memory, no file writes, an SQLite authorizer (no ATTACH, no PRAGMA except
read-only schema lookups, no extensions), a VM-step budget, statement/row/cell caps."""
import json
import resource
import signal
import sqlite3
import sys

MAX_STATEMENTS, MAX_ROWS, MAX_CELL, STEP_BUDGET = 20, 200, 200, 20_000  # STEP_BUDGET x 1000 SQLite VM instructions

resource.setrlimit(resource.RLIMIT_CPU, (3, 3))
resource.setrlimit(resource.RLIMIT_AS, (512 << 20, 512 << 20))
resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))  # no file may grow: blocks VACUUM INTO, ATTACH-created files, etc.
signal.signal(signal.SIGXFSZ, signal.SIG_IGN)       # turn a write attempt into an error instead of killing us

SAFE_PRAGMAS = {"table_info", "table_xinfo", "table_list", "index_list", "index_info", "foreign_key_list"}
DENIED_FUNCTIONS = {"load_extension", "readfile", "writefile", "fts3_tokenizer", "edit"}


def guard(action, arg1, arg2, _db, _trigger):
    if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_PRAGMA:
        return sqlite3.SQLITE_OK if (arg1 or "").lower() in SAFE_PRAGMAS else sqlite3.SQLITE_DENY  # read-only lookups
    if action == sqlite3.SQLITE_FUNCTION and (arg2 or "").lower() in DENIED_FUNCTIONS:
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK


def statements(script):
    buf = ""
    for ch in script:  # split at each ';' that ends a complete statement (not one inside a string or comment)
        buf += ch
        if ch == ";" and sqlite3.complete_statement(buf):
            yield buf.strip()
            buf = ""
    if buf.strip():
        yield buf.strip()  # an unterminated last statement still runs (students often forget the ;)


def lock_down(db):
    db.set_authorizer(guard)
    steps = [0]

    def budget():
        steps[0] += 1
        return steps[0] > STEP_BUDGET  # non-zero aborts the statement ("interrupted")
    db.set_progress_handler(budget, 1000)


def run(setup, script, untrusted, untrusted_setup=False):
    db = sqlite3.connect(":memory:", isolation_level=None)
    db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 1_000_000)
    db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 20_000)
    db.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
    if untrusted_setup:
        lock_down(db)
    db.executescript(setup)
    if untrusted and not untrusted_setup:
        lock_down(db)
    results = []
    for i, stmt in enumerate(statements(script)):
        if i >= MAX_STATEMENTS:
            raise ValueError(f"at most {MAX_STATEMENTS} statements per run")
        cur = db.execute(stmt)
        if cur.description:
            rows = cur.fetchmany(MAX_ROWS + 1)
            results.append({"columns": [d[0] for d in cur.description],
                            "rows": [["NULL" if v is None else str(v)[:MAX_CELL] for v in r] for r in rows[:MAX_ROWS]],
                            "truncated": len(rows) > MAX_ROWS})
    return results


req = json.load(sys.stdin)
ai_lab = bool(req.get("untrustedSetup"))
out = {"ok": True, "results": []}
try:
    out["results"] = run(req["setup"], req["query"], untrusted=True, untrusted_setup=ai_lab)
except MemoryError:
    out = {"ok": False, "error": "query used too much memory"}
except (sqlite3.Error, ValueError) as e:
    msg = str(e)
    out = {"ok": False, "error": "query stopped: it ran too long" if msg == "interrupted" else
           "not allowed in the lab (ATTACH, PRAGMA and extensions are blocked)" if "authoriz" in msg else msg}
if out["ok"] and req.get("reference"):
    try:
        ref = run(req["setup"], req["reference"], untrusted=ai_lab, untrusted_setup=ai_lab)
    except (sqlite3.Error, ValueError, MemoryError):
        ref = []  # a broken AI reference just means no match badge
    mine = out["results"][-1] if out["results"] else None
    out["matchesReference"] = bool(ref) and mine is not None and mine["columns"] == ref[-1]["columns"] and mine["rows"] == ref[-1]["rows"]
print(json.dumps(out))
