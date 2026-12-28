import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));

// The published Excalidraw 0.18.1 package omits its license file.
function excalidrawLicense(): Plugin {
  const notice = readFileSync(new URL("./licenses/excalidraw-0.18.1.txt", import.meta.url), "utf8").trimEnd();
  const heading = "## @excalidraw/excalidraw - 0.18.1 (MIT)";
  return {
    name: "ink-excalidraw-license",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const asset = bundle["licenses.md"];
        if (asset?.type !== "asset" || typeof asset.source !== "string" || !asset.source.includes(heading)) {
          this.error("Excalidraw license entry missing or version changed.");
        }
        if (!asset.source.includes(notice)) asset.source = asset.source.replace(heading, `${heading}\n\n${notice}`);
        if (!asset.source.includes(notice)) this.error("Excalidraw license notice missing.");
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  // The shared .env also holds server secrets; expose public values one by one.
  const env = loadEnv(mode, rootDir, "");
  let localSupabase = false;
  try { localSupabase = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(env.SUPABASE_URL).hostname); } catch {}
  const palmCountsEnabled = env.PALM_EXPERIMENT_COUNTS_ENABLED === "true" || (env.PALM_EXPERIMENT_COUNTS_ENABLED !== "false" && mode === "development" && localSupabase);
  const devStudySpace: Plugin = {
    name: "ink-dev-study-space",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/config.js", (_req, res) => {
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.end('window.__INK_CONFIG__ = { version: "development", studySpaceEnabled: true };\n');
      });
    }
  };
  const studySpaceEnabled = mode === "development" && env.STUDY_SPACE_ENABLED === "true";
  return {
    plugins: [react(), tailwindcss(), excalidrawLicense(), ...(studySpaceEnabled ? [devStudySpace] : [])],
    // Lists every bundled library with its license, served as /licenses.md.
    build: {
      sourcemap: true,
      license: { fileName: "licenses.md" },
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              // Keep Yjs/lib0 and Zod/schemas isolated from lazy route chunks so circular imports cannot hit TDZ.
              { name: "yjs", test: /[\\/]node_modules[\\/](yjs|lib0)[\\/]/, priority: 30 },
              { name: "schemas", test: /[\\/](node_modules[\\/]zod|packages[\\/]schemas)[\\/]/, priority: 20 }
            ]
          }
        }
      }
    },
    define: {
      __SUPABASE_URL__: JSON.stringify(env.SUPABASE_URL ?? ""),
      __SUPABASE_ANON_KEY__: JSON.stringify(env.SUPABASE_ANON_KEY ?? ""),
      __PALM_COUNTS_ENABLED__: JSON.stringify(palmCountsEnabled)
    },
    server: {
      proxy: { "/api": `http://localhost:${env.PORT || 3001}` }
    }
  };
});
