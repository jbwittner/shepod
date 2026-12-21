import { UnauthorizedException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { actorOf } from "../../../src/api/actor.ts";

describe("actorOf", () => {
  it("returns the actor the session gate placed on the request", () => {
    expect(actorOf({ actor: { name: "owner" } })).toEqual({ name: "owner" });
  });

  it("throws Unauthorized when no gate placed an actor", () => {
    expect(() => actorOf({})).toThrow(UnauthorizedException);
  });
});
