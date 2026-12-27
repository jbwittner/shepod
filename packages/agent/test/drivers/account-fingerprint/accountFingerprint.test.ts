import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { accountFingerprint } from "../../../src/drivers/account-fingerprint.ts";

describe("accountFingerprint", () => {
  it("is the same for the same subscription, and another for another one", () => {
    const fingerprint = accountFingerprint("claude-code", "one");

    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(accountFingerprint("claude-code", "one")).toBe(fingerprint);
    expect(accountFingerprint("claude-code", "two")).not.toBe(fingerprint);
    expect(accountFingerprint("codex", "one")).not.toBe(fingerprint);
  });

  it("is not the digest that anyone would make of the identity alone", () => {
    const digest = createHash("sha256").update("one").digest("hex");

    expect(accountFingerprint("claude-code", "one")).not.toBe(digest);
  });
});
