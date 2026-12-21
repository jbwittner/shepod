import { describe, expect, it } from "vitest";

import { LiveSchema } from "../../../src/index.ts";

describe("LiveSchema", () => {
  it("accepts the core response", () => {
    expect(LiveSchema.parse({ status: "ok" })).toEqual({ status: "ok" });
  });

  it("rejects another status", () => {
    expect(LiveSchema.safeParse({ status: "ko" }).success).toBe(false);
  });
});
