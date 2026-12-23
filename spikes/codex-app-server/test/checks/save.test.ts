import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Checks } from "../../checks.ts";
import { MADE_UP_EMAIL } from "../helpers.ts";

describe("Checks.save", () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "codex-checks-"));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  /** Reads what save() wrote. */
  function readResults(): unknown {
    return JSON.parse(readFileSync(join(folder, "results", "profile.json"), "utf8"));
  }

  it("writes the checks in order, redacted", () => {
    const checks = new Checks("profile", folder);
    checks.ok("model", true, { email: MADE_UP_EMAIL });
    checks.note("models", ["a", "b"]);

    expect(checks.save()).toBe(true);
    expect(readResults()).toEqual([
      { name: "model", verdict: "ok", detail: { email: "<redacted>" } },
      { name: "models", verdict: "note", detail: ["a", "b"] },
    ]);
  });

  it("returns false when a check is ko", () => {
    const checks = new Checks("profile", folder);
    checks.ok("model", true);
    checks.ok("effort", false, "not sent");

    expect(checks.save()).toBe(false);
    expect(readResults()).toEqual([
      { name: "model", verdict: "ok" },
      { name: "effort", verdict: "ko", detail: "not sent" },
    ]);
  });

  it("writes absent as absent, which is not a failure", () => {
    const checks = new Checks("profile", folder);
    checks.absent("question", "no question came");

    expect(checks.save()).toBe(true);
    expect(readResults()).toEqual([
      { name: "question", verdict: "absent", detail: "no question came" },
    ]);
  });

  /** A detail that redact() cannot clean: an address cut over two deltas. */
  const CUT_SECRET = ["jane.doe@exam", "ple.org"].map((delta) => ({
    method: "item/agentMessage/delta",
    params: { threadId: "thread-1", turnId: "turn-1", itemId: "item-1", delta },
  }));

  it("refuses only the detail that may hold a secret, writes the rest, and returns false", () => {
    const checks = new Checks("profile", folder);
    checks.ok("model", true, "sent");
    checks.ok("events", true, CUT_SECRET);
    checks.note("models", ["a"]);

    expect(checks.save()).toBe(false);
    expect(readResults()).toEqual([
      { name: "model", verdict: "ok", detail: "sent" },
      { name: "events", verdict: "ok", detail: "refused: may hold a secret" },
      { name: "models", verdict: "note", detail: ["a"] },
    ]);
  });

  it("writes no file when a secret is cut over the details of two checks", () => {
    const checks = new Checks("profile", folder);
    checks.note("first", CUT_SECRET[0]);
    checks.note("second", CUT_SECRET[1]);

    expect(() => checks.save()).toThrow("results/profile.json may hold a secret: not written");
    expect(existsSync(join(folder, "results", "profile.json"))).toBe(false);
  });
});
