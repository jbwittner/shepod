import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Checks } from "../../checks.ts";

describe("Checks.absent", () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "codex-checks-"));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  it("is neither ok nor ko: the expected event never came", () => {
    const checks = new Checks("profile", folder);
    checks.absent("question");
    checks.save();

    const written = readFileSync(join(folder, "results", "profile.json"), "utf8");
    expect(JSON.parse(written)).toEqual([{ name: "question", verdict: "absent" }]);
  });
});
