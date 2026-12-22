import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

/**
 * Injiziert nach dem Build die Liste aller gebauten Assets (inkl. index.html)
 * in dist/sw.js, damit die PWA auch offline vollständig geladen werden kann.
 */
function injectPrecache() {
  return {
    name: "habitus-inject-precache",
    apply: "build",
    closeBundle() {
      const dist = path.resolve(process.cwd(), "dist");
      const swPath = path.join(dist, "sw.js");
      if (!fs.existsSync(swPath)) return;
      const files = [];
      const walk = (dir, prefix) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            walk(path.join(dir, entry.name), `${prefix}${entry.name}/`);
          } else {
            files.push(`/${prefix}${entry.name}`);
          }
        }
      };
      if (fs.existsSync(path.join(dist, "assets"))) walk(path.join(dist, "assets"), "assets/");
      if (fs.existsSync(path.join(dist, "icons"))) walk(path.join(dist, "icons"), "icons/");
      files.push("/index.html", "/favicon.svg");
      files.sort();
      let sw = fs.readFileSync(swPath, "utf8");
      sw = sw.replace("const PRECACHE = [];", `const PRECACHE = ${JSON.stringify(files)};`);
      fs.writeFileSync(swPath, sw);
    },
  };
}

export default defineConfig({
  plugins: [react(), injectPrecache()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/health": "http://127.0.0.1:8080",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
