import { describe, expect, it } from "vitest";

import { unsupportedSettingMessage } from "../../../src/index.ts";

describe("unsupportedSettingMessage", () => {
  it("says that Codex agents cannot apply this setting yet", () => {
    expect(unsupportedSettingMessage("SOUL.md")).toBe("Codex agents cannot apply SOUL.md yet.");
  });
});
