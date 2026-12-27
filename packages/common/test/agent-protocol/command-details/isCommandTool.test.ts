import { describe, expect, it } from "vitest";

import { isCommandTool } from "../../../src/index.ts";

describe("isCommandTool", () => {
  it.each(["Bash", "command"])("recognizes %s, the command of a provider", (name) => {
    expect(isCommandTool(name)).toBe(true);
  });

  it.each(["Read", "patch", "bash", ""])("refuses %j", (name) => {
    expect(isCommandTool(name)).toBe(false);
  });
});
