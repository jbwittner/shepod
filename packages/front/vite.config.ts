import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defaultClientConditions, defineConfig } from "vite";

/** The local core that serves the API in development. */
const CORE_URL = "http://localhost:8080";

/** Delay between two checks that the core still serves the version of the page that is open. */
const VERSION_CHECK_INTERVAL_MS = 10_000;

/** Runes mode for the project's own components; libraries (undefined) keep their own mode. */
function runesMode({ filename }: { filename: string }): boolean | undefined {
  let mode: boolean | undefined = true;
  const isLibrary = filename.split(/[/\\]/).includes("node_modules");
  if (isLibrary) {
    mode = undefined;
  }
  return mode;
}

export default defineConfig({
  // "source": the shared package (@jbwittner/shepod-common) is read from its sources, without a prior build.
  resolve: { conditions: ["source", ...defaultClientConditions] },
  server: {
    // In development, the API is served by the local core. changeOrigin stays false, unlike Vite's
    // short form: the core refuses a write whose Origin names another host than the Host header.
    proxy: {
      "/api": { target: CORE_URL, changeOrigin: false },
      "/livez": { target: CORE_URL, changeOrigin: false },
      "/readyz": { target: CORE_URL, changeOrigin: false },
    },
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      compilerOptions: {
        // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
        runes: runesMode,
      },
      // Static application (SPA): the core serves build/ and returns index.html for any unknown route.
      adapter: adapter({ fallback: "index.html" }),
      // Tells an open page that the core was updated ("updated" of $app/state); not in development.
      version: { pollInterval: VERSION_CHECK_INTERVAL_MS },
      // Written in index.html, with the hash of its only inline script: an answer that got around the
      // Markdown's rules would still run nothing. The core adds frame-ancestors, which a page cannot set.
      csp: {
        mode: "hash",
        directives: {
          "default-src": ["none"],
          "script-src": ["self"],
          "style-src": ["self"],
          // The style attributes of the components, which run nothing.
          "style-src-attr": ["unsafe-inline"],
          // Vite puts the smallest font files in the stylesheet itself.
          "font-src": ["self", "data:"],
          "img-src": ["self", "data:"],
          "connect-src": ["self"],
          "base-uri": ["none"],
          "form-action": ["self"],
        },
      },
    }),
  ],
});
