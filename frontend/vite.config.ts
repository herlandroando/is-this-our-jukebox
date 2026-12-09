import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootPkgPath = join(__dirname, "..", "package.json");
let appVersion = "2.1.0";
try {
  const pkg = JSON.parse(readFileSync(rootPkgPath, "utf8"));
  if (typeof pkg.version === "string" && pkg.version.trim()) {
    appVersion = pkg.version.trim();
  }
} catch {}

export default defineConfig(({ mode }) => {
  const buildId =
    mode === "development"
      ? "dev"
      : `${appVersion}-${Date.now().toString(36)}`;

  return {
    plugins: [
      vue(),
      tailwindcss(),
      {
        name: "emit-version-manifest",
        closeBundle() {
          if (mode === "development") return;
          const outDir = join(__dirname, "dist");
          mkdirSync(outDir, { recursive: true });
          writeFileSync(
            join(outDir, "version.json"),
            JSON.stringify(
              {
                version: appVersion,
                buildId,
                builtAt: new Date().toISOString(),
              },
              null,
              2
            ),
            "utf8"
          );
        },
      },
    ],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __BUILD_ID__: JSON.stringify(buildId),
    },
    server: {
      port: 5173,
      proxy: {
        "/api": "http://127.0.0.1:3000",
        "/ws": {
          target: "ws://127.0.0.1:3000",
          ws: true,
        },
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ["vue", "vue-router", "qrcode"],
          },
        },
      },
    },
  };
});
