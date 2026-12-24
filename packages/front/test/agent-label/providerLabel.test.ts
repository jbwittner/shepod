import { describe, expect, it } from "vitest";

import { providerLabel } from "../../src/lib/agent-label.ts";

describe("providerLabel", () => {
  it("names each provider as its users know it", () => {
    expect(providerLabel("claude-code")).toBe("Claude Code");
    expect(providerLabel("codex")).toBe("Codex");
  });
});
