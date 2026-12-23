import { describe, expect, it } from "vitest";

import { compareFingerprints, type Fingerprint } from "../../login-file.ts";

/** A fingerprint before the renewal, with made-up hashes. */
const BEFORE: Fingerprint = {
  keys: ["last_refresh", "tokens"],
  mode: "0600",
  lastRefresh: "2026-12-22T00:00:00Z",
  tokens: { access_token: "aaaaaaaa", id_token: "bbbbbbbb" },
};

describe("compareFingerprints", () => {
  it("finds nothing between two equal fingerprints", () => {
    expect(compareFingerprints(BEFORE, structuredClone(BEFORE))).toEqual({
      changedTokens: [],
      unchangedTokens: ["access_token", "id_token"],
      addedKeys: [],
      removedKeys: [],
      isSameMode: true,
      isLastRefreshChanged: false,
    });
  });

  it("names what changed, without any hash nor date", () => {
    const after: Fingerprint = {
      keys: ["agent_identity", "tokens"],
      mode: "0644",
      lastRefresh: "2026-12-23T00:00:00Z",
      tokens: { access_token: "cccccccc", id_token: "bbbbbbbb" },
    };

    const changes = compareFingerprints(BEFORE, after);

    expect(changes).toEqual({
      changedTokens: ["access_token"],
      unchangedTokens: ["id_token"],
      addedKeys: ["agent_identity"],
      removedKeys: ["last_refresh"],
      isSameMode: false,
      isLastRefreshChanged: true,
    });
    expect(JSON.stringify(changes)).not.toMatch(/aaaaaaaa|bbbbbbbb|cccccccc|2026/);
  });

  it("counts a token that appears or disappears as changed", () => {
    const after = { ...BEFORE, tokens: { id_token: "bbbbbbbb", refresh_token: "dddddddd" } };

    expect(compareFingerprints(BEFORE, after).changedTokens).toEqual([
      "access_token",
      "refresh_token",
    ]);
  });
});
