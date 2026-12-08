import fs from "node:fs";

/** Load .env (if present) before any module reads process.env. Real env vars win. */
if (fs.existsSync(".env")) {
  try {
    process.loadEnvFile(".env");
  } catch (e) {
    console.warn(`.env not loaded: ${(e as Error).message}`);
  }
}
