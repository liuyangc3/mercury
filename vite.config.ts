import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

function copyExtensionAssets() {
  return {
    name: "copy-extension-assets",
    closeBundle() {
      mkdirSync("dist/icons", { recursive: true });
      copyFileSync("manifest.json", "dist/manifest.json");
      cpSync("icons", "dist/icons", { recursive: true });
      copyFileSync("src/content/styles.css", "dist/content.css");
    },
  };
}

export default defineConfig(({ mode }) => {
  if (mode === "content") {
    return {
      publicDir: false,
      build: {
        outDir: "dist",
        emptyOutDir: false,
        sourcemap: false,
        lib: {
          entry: resolve(__dirname, "src/content/index.ts"),
          name: "NitAiContent",
          formats: ["iife"],
          fileName: () => "content.js",
        },
        rollupOptions: {
          output: {
            inlineDynamicImports: true,
            extend: true,
          },
        },
      },
    };
  }

  return {
    publicDir: false,
    plugins: [copyExtensionAssets()],
    build: {
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        input: {
          background: resolve(__dirname, "src/background/service-worker.ts"),
          popup: resolve(__dirname, "popup.html"),
          options: resolve(__dirname, "options.html"),
          chat: resolve(__dirname, "chat.html"),
        },
        output: {
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name]-[hash].js",
          assetFileNames: "assets/[name]-[hash][extname]",
        },
      },
    },
  };
});
