import { describe, expect, it } from "vitest";

import { announcedVersion } from "../../../src/config/version.ts";

describe("announcedVersion", () => {
  it("gives the package's version to a built agent", () => {
    const entryPoint = "file:///opt/shepod-agent/dist/main.js";
    expect(announcedVersion("0.1.0-main-3f2a1c9", entryPoint)).toBe("0.1.0-main-3f2a1c9");
  });

  it("marks an agent run from its sources, whose version says nothing of its code", () => {
    const entryPoint = "file:///home/me/shepod/packages/agent/src/main.ts";
    expect(announcedVersion("0.1.0", entryPoint)).toBe("0.1.0-dev");
  });
});
