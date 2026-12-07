import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const api = `http://localhost:${process.env.PORT ?? 8080}`;
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  build: { outDir: fileURLToPath(new URL("../dist", import.meta.url)), emptyOutDir: true },
  server: { fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] },
    proxy: { "/api": api, "/pyodide": api, "/ws": { target: api.replace("http", "ws"), ws: true } } },
});
