import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { LossRequestSchema } from "../../../src/index.ts";

const REQUEST = { type: "loss_request", requestId: randomUUID(), conversationId: randomUUID() };

describe("LossRequestSchema", () => {
  it("accepts a request about a conversation", () => {
    expect(LossRequestSchema.parse(REQUEST)).toEqual(REQUEST);
  });

  it.each([{ conversationId: "../other" }, { requestId: "1" }, { command: "git" }])(
    "refuses %o",
    (fields) => {
      expect(LossRequestSchema.safeParse({ ...REQUEST, ...fields }).success).toBe(false);
    },
  );
});
