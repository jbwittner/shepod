import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { frontEndDir, startCore, stopAfterTest, testConfig } from "../helpers.ts";

describe("prepareApp", () => {
  it.each(["/", "/agents/demo", "/app.js", "/api/agents", "/api/unknown", "/livez"])(
    "protects the answer to %s from other sites and from a guessed type",
    async (path) => {
      const staticDir = frontEndDir("<html>shepod</html>");
      writeFileSync(join(staticDir, "app.js"), "export {};");
      const core = stopAfterTest(await startCore({ config: testConfig({ staticDir }) }));

      const { headers } = await fetch(`${core.url}${path}`);

      expect(headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("referrer-policy")).toBe("same-origin");
      expect(headers.get("x-powered-by")).toBeNull();
    },
  );
});
