import { describe, expect, it } from "vitest";

import { readSession } from "../../src/lib/session.ts";
import { answering, unreachable } from "../helpers.ts";

describe("readSession", () => {
  it("is signed in, with the actor, when the core answers the session", async () => {
    const core = answering(200, { actor: { name: "owner" } });
    expect(await readSession(core.fetcher)).toEqual({
      status: "signed_in",
      actor: { name: "owner" },
    });
    expect(core.sent).toEqual([{ path: "/api/session", method: "GET", body: undefined }]);
  });

  it("is signed out when the core answers 401", async () => {
    expect(await readSession(answering(401).fetcher)).toEqual({ status: "signed_out" });
  });

  it("is unreachable when the core does not answer, or breaks the contract", async () => {
    expect(await readSession(unreachable())).toEqual({ status: "unreachable" });
    expect(await readSession(answering(200, { user: "me" }).fetcher)).toEqual({
      status: "unreachable",
    });
  });
});
