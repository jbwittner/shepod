import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defaultClientConditions, defineConfig } from "vite";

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
  // "source": the contracts (@jbwittner/shepod-front-api) are read from their sources, without a prior build.
  resolve: { conditions: ["source", ...defaultClientConditions] },
  server: {
    // In development, the API is served by the local core.
    proxy: {
      "/api": "http://localhost:8080",
      "/livez": "http://localhost:8080",
      "/readyz": "http://localhost:8080",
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
    }),
  ],
});
