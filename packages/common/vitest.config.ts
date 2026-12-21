import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// "source": the other repository modules are read from their sources, without a prior build.
export default defineConfig({
  resolve: { conditions: ["source", ...defaultServerConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
  test: { include: ["test/**/*.test.ts"] },
});
