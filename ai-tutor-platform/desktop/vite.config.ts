import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Renderer bundle, loaded by Electron from app://./index.html (relative asset paths).
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
