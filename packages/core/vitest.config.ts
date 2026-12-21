import swc from "unplugin-swc";
import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// "source": the other repository modules are read from their sources, without a prior build.
// SWC compiles the tests and sources, since Vite's own transform emits no decorator metadata.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  resolve: { conditions: ["source", ...defaultServerConditions] },
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
  test: { include: ["test/**/*.test.ts"] },
});
