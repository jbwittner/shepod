import { describe, expect, it } from "vitest";

import { isProfileFilePath, PROFILE_PATH_MAX_LENGTH } from "../../../src/index.ts";

describe("isProfileFilePath", () => {
  it.each(["skills/java/SKILL.md", "agents/reviewer.md", "skills/a/b c/é..txt", "skills/a/.env"])(
    "accepts %s",
    (path) => {
      expect(isProfileFilePath(path)).toBe(true);
    },
  );

  it.each([
    "",
    "skills",
    "skills/",
    "/skills/a",
    "../skills/a",
    "skills/../a",
    "skills/./a",
    "skills//a",
    "skills/a/",
    "skills\\a",
    "skills/a\\..\\b",
    "skills/a\0b",
    "hooks/hooks.json",
    ".mcp.json",
    "SOUL.md",
  ])("refuses %j", (path) => {
    expect(isProfileFilePath(path)).toBe(false);
  });

  it("bounds the length", () => {
    const longest = "skills/".padEnd(PROFILE_PATH_MAX_LENGTH, "a");

    expect(isProfileFilePath(longest)).toBe(true);
    expect(isProfileFilePath(`${longest}a`)).toBe(false);
  });
});
