"""Builds each notebook spec with nbformat and executes it with nbclient so all outputs are real.
Called by scripts/build-notebooks.ts; fails loudly if any cell raises."""
import json
import os
import sys
import tempfile

import nbformat
from nbclient import NotebookClient

specs = json.load(open(sys.argv[1], encoding="utf-8"))
failed = []
for s in specs:
    nb = nbformat.v4.new_notebook()
    nb.metadata = {"kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"},
                   "language_info": {"name": "python"},
                   "liveboard": {"course": s["course"], "lesson": s["lesson"], "hash": s["hash"]}}
    nb.cells = [nbformat.v4.new_markdown_cell(c["source"]) if c["kind"] == "markdown" else nbformat.v4.new_code_cell(c["source"])
                for c in s["cells"]]
    with tempfile.TemporaryDirectory() as work:  # each notebook runs in an empty folder
        try:
            client = NotebookClient(nb, timeout=120, kernel_name="python3", resources={"metadata": {"path": work}})
            client.km = client.create_kernel_manager()
            client.km.transport = "ipc"  # local socket files instead of TCP ports
            client.km.ip = os.path.join(work, "kernel")
            client.execute()
        except Exception as e:  # noqa: BLE001 - report every failing notebook, then exit non-zero
            failed.append(f"{s['course']}/{s['lesson']}: {str(e).strip().splitlines()[-1][:300]}")
            continue
    for i, cell in enumerate(nb.cells):  # stable ids keep diffs small across rebuilds
        cell["id"] = f"{s['lesson']}-{i}"
        if cell.cell_type == "code":
            cell.metadata = {}
            for o in cell.outputs:
                if o.get("output_type") == "stream":
                    o.pop("metadata", None)
    with open(s["path"], "w", encoding="utf-8") as f:
        nbformat.write(nb, f)
    print("ok ", s["course"], s["lesson"], flush=True)
if failed:
    print(f"\n{len(failed)} notebook(s) failed:\n- " + "\n- ".join(failed), file=sys.stderr)
    sys.exit(1)
