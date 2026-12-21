import { describe, expect, it } from "vitest";

import { signOut } from "../../src/lib/session.ts";
import { answering, unreachable } from "../helpers.ts";

describe("signOut", () => {
  it("deletes the session and is true when the core signed out", async () => {
    const core = answering(204);
    expect(await signOut(core.fetcher)).toBe(true);
    expect(core.sent).toEqual([{ path: "/api/session", method: "DELETE", body: undefined }]);
  });

  it("is false when the core does not answer or refuses", async () => {
    expect(await signOut(unreachable())).toBe(false);
    expect(await signOut(answering(403).fetcher)).toBe(false);
  });
});
