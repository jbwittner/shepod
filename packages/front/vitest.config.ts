import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// The front end's pure logic (src/lib/) is tested without SvelteKit. The plugin compiles the components for
// the tests that render one as HTML, without a browser.
// "source": the shared package (@jbwittner/shepod-common) is read from its sources, without a prior build.
export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ["source", ...defaultServerConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
  test: { include: ["test/**/*.test.ts"] },
});
