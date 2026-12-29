import { describe, expect, it } from "vitest";

import { type CancelTurnRequest, CancelTurnRequestSchema } from "../../../src/index.ts";

const request: CancelTurnRequest = { turnId: "7c9e6679-7425-40de-944b-e07fc1f90ae7" };

describe("CancelTurnRequestSchema", () => {
  it("accepts the id of a turn", () => {
    expect(CancelTurnRequestSchema.parse(request)).toEqual(request);
  });

  it("rejects a missing id, or one that is not a UUID", () => {
    expect(CancelTurnRequestSchema.safeParse({}).success).toBe(false);
    expect(CancelTurnRequestSchema.safeParse({ turnId: "../turn" }).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(CancelTurnRequestSchema.safeParse({ ...request, extra: true }).success).toBe(false);
  });
});
