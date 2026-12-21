import { describe, expect, it } from "vitest";

import { ReadySchema } from "../../../src/index.ts";

describe("ReadySchema", () => {
  it("accepts the shutdown state", () => {
    expect(ReadySchema.parse({ status: "shutting_down" })).toEqual({ status: "shutting_down" });
  });

  it("accepts the database unavailable state", () => {
    expect(ReadySchema.parse({ status: "database_unavailable" })).toEqual({
      status: "database_unavailable",
    });
  });
});
