import { describe, expect, it } from "vitest";

import { SessionSchema } from "../../../src/index.ts";

describe("SessionSchema", () => {
  it("accepts the signed-in actor", () => {
    expect(SessionSchema.parse({ actor: { name: "owner" } })).toEqual({ actor: { name: "owner" } });
  });

  it("refuses a session without an actor", () => {
    expect(SessionSchema.safeParse({}).success).toBe(false);
  });
});
