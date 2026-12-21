import { describe, expect, it } from "vitest";

import { type StopTurnRequest, StopTurnRequestSchema } from "../../../src/index.ts";

const request: StopTurnRequest = { turnId: "7c9e6679-7425-40de-944b-e07fc1f90ae7" };

describe("StopTurnRequestSchema", () => {
  it("accepts the id of a turn", () => {
    expect(StopTurnRequestSchema.parse(request)).toEqual(request);
  });

  it("rejects a missing id, or one that is not a UUID", () => {
    expect(StopTurnRequestSchema.safeParse({}).success).toBe(false);
    expect(StopTurnRequestSchema.safeParse({ turnId: "../turn" }).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(StopTurnRequestSchema.safeParse({ ...request, extra: true }).success).toBe(false);
  });
});
