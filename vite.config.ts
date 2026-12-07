import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Lets us import only the parts of Monaco we need (see src/lib/monaco-core.ts).
      "monaco-esm": fileURLToPath(new URL("./node_modules/monaco-editor/esm/vs", import.meta.url)),
    },
  },
  // The dev pre-bundler turns "?worker" imports of aliased paths into plain
  // modules (no default export), which breaks Monaco in `npm run dev`.
  optimizeDeps: { exclude: ["monaco-esm/editor/editor.worker.js?worker"] },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "safari15",
    minify: true,
    sourcemap: false,
    chunkSizeWarningLimit: 6000,
  },
});
