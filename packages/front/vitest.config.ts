import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// The front end's pure logic (src/lib/) is tested without SvelteKit.
// "source": the shared package (@jbwittner/shepod-common) is read from its sources, without a prior build.
export default defineConfig({
  resolve: { conditions: ["source", ...defaultServerConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
  test: { include: ["test/**/*.test.ts"] },
});
