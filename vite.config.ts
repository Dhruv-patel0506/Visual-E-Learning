import { defineConfig } from "vite";

export default defineConfig({
  base: "./", // relative paths so the same build loads from Tauri, Capacitor and static hosting
  server: { proxy: { "/api": "http://localhost:8787" } },
  build: { target: "es2020", outDir: "dist", chunkSizeWarningLimit: 900 },
});
