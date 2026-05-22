import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

// Plugin CSS is handled by Tailwind CLI as a separate step in petal/build.py
// (see _build_plugin_css). @tailwindcss/vite was tried here but does not
// scan source files in lib mode — the JS module graph isn't exposed to it
// the way it is in SPA builds. The CLI works correctly because it does its
// own filesystem scanning driven by the plugin's @source directives.

const entry = process.env.VITE_PLUGIN_ENTRY;
const outDir = process.env.VITE_PLUGIN_OUT;
const globalName = process.env.VITE_PLUGIN_NAME || "EmbeddrPlugin";
const format = process.env.VITE_PLUGIN_FORMAT || "umd";
const bundleBase = process.env.VITE_PLUGIN_BUNDLE_BASE || "index";
const rootDir = process.env.VITE_PLUGIN_ROOT || path.dirname(entry || "");
const defineJson = process.env.VITE_PLUGIN_DEFINE_JSON || "{}";
const externalsJson = process.env.VITE_PLUGIN_EXTERNALS_JSON || "[]";
const globalsJson = process.env.VITE_PLUGIN_GLOBALS_JSON || "{}";
const extraExternals = JSON.parse(externalsJson) as string[];
const extraGlobals = JSON.parse(globalsJson) as Record<string, string>;
const baseExternals = new Set([
  "react",
  "react-dom",
  "@embeddr/react-ui",
  "lucide-react",
  "@tanstack/react-query",
  "recharts",
  "three",
  ...extraExternals,
]);
const baseGlobals: Record<string, string> = {
  react: "React",
  "react-dom": "ReactDOM",
  "@embeddr/react-ui": "EmbeddrUI",
  "lucide-react": "Lucide",
  "@tanstack/react-query": "ReactQuery",
  recharts: "Recharts",
  three: "THREE",
  ...extraGlobals,
};

if (!entry || !outDir) {
  throw new Error(
    "VITE_PLUGIN_ENTRY and VITE_PLUGIN_OUT must be set for plugin builds",
  );
}

export default defineConfig({
  plugins: [react({ jsxRuntime: "classic" })],
  root: rootDir,
  define: {
    "process.env.NODE_ENV": '"production"',
    ...JSON.parse(defineJson),
  },
  build: {
    outDir,
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry,
      formats: [format as "umd" | "es"],
      name: globalName,
      fileName: () => `${bundleBase}.${format}.js`,
    },
    rollupOptions: {
      external: (id) =>
        baseExternals.has(id) || id.startsWith("@embeddr/react-ui/"),
      output: {
        globals: (id) => {
          if (baseGlobals[id]) return baseGlobals[id];
          if (id.startsWith("@embeddr/react-ui/")) return "EmbeddrUI";
          return undefined;
        },
        exports: "named",
      },
    },
  },
});
