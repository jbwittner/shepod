import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Checks } from "../../checks.ts";

describe("Checks.note", () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "codex-checks-"));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  it("keeps what was seen, without judging it", () => {
    const checks = new Checks("profile", folder);
    checks.note("models", ["a"]);
    checks.save();

    const written = readFileSync(join(folder, "results", "profile.json"), "utf8");
    expect(JSON.parse(written)).toEqual([{ name: "models", verdict: "note", detail: ["a"] }]);
  });
});
