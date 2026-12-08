import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Runs a lesson's code sample to capture its real output. Generated code is untrusted:
 * it runs in a throwaway directory, with an empty environment and a hard timeout.
 * In production set CODE_RUNNER=off and verify in an isolated container instead
 * (or point CODE_RUNNER_URL at a sandbox service).
 */
export async function runCode(language: string, code: string): Promise<{ ok: boolean; output: string }> {
  const lang = language.toLowerCase();
  const kind = /^py/.test(lang) ? "python" : /^(js|javascript|node|mjs)$/.test(lang) ? "node" : null;
  if (!kind || process.env.CODE_RUNNER === "off") return { ok: false, output: "" };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cc-run-"));
  const file = path.join(dir, kind === "python" ? "main.py" : "main.mjs");
  await fs.writeFile(file, code);
  try {
    const output = await new Promise<string>((resolve, reject) =>
      execFile(
        kind === "python" ? "python3" : process.execPath,
        kind === "python" ? ["-I", file] : [file],
        { cwd: dir, timeout: 15_000, maxBuffer: 256 * 1024, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir } },
        (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout)),
      ),
    );
    return { ok: true, output: output.trimEnd() };
  } catch (e) {
    return { ok: false, output: (e as Error).message.slice(0, 2000) };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
