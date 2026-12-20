import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// The front end's pure logic (src/lib/) is tested without SvelteKit.
// "source": the contracts (@jbwittner/shepod-front-api) are read from their sources, without a prior build.
export default defineConfig({
  resolve: { conditions: ["source", ...defaultServerConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
  test: { include: ["test/**/*.test.ts"] },
});
