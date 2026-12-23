import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Checks } from "../../checks.ts";

describe("Checks.ok", () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "codex-checks-"));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  it("is ok when true, and ko when false", () => {
    const checks = new Checks("profile", folder);
    checks.ok("model", true, 1);
    checks.ok("effort", false, 2);
    checks.save();

    const written = readFileSync(join(folder, "results", "profile.json"), "utf8");
    expect(JSON.parse(written)).toEqual([
      { name: "model", verdict: "ok", detail: 1 },
      { name: "effort", verdict: "ko", detail: 2 },
    ]);
  });
});
