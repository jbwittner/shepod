import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { CHANGED_PATH_MAX_LENGTH, ChangesRequestSchema } from "../../../src/index.ts";

const LIST = {
  type: "changes_request",
  requestId: randomUUID(),
  conversationId: randomUUID(),
};

describe("ChangesRequestSchema", () => {
  it("accepts a request for the list, and one for the diff of a file", () => {
    const diff = { ...LIST, file: { repository: "", path: "src/a b.ts" } };
    expect(ChangesRequestSchema.parse(LIST)).toEqual(LIST);
    expect(ChangesRequestSchema.parse(diff)).toEqual(diff);
  });

  it.each([
    { conversationId: "../other" },
    { file: { repository: "" } },
    { file: { repository: "", path: "" } },
    { file: { repository: "", path: "a".repeat(CHANGED_PATH_MAX_LENGTH + 1) } },
    { command: "git" },
  ])("refuses %o", (fields) => {
    expect(ChangesRequestSchema.safeParse({ ...LIST, ...fields }).success).toBe(false);
  });
});
