import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  CHANGED_PATH_MAX_LENGTH,
  CHANGED_REPOSITORIES_MAX,
  LossAnswerSchema,
} from "../../../src/index.ts";

const REPOSITORY = {
  path: "shop-api",
  counts: { uncommittedFiles: 3, unpushedCommits: 2, stashes: 1 },
};
const LOSS = {
  kind: "loss",
  repositories: [REPOSITORY, { path: "shop-front" }],
  omittedRepositories: 0,
  looseFiles: 12,
  isSearchCut: false,
};

/** Whether the contract accepts an answer that holds this result. */
function isAccepted(result: unknown): boolean {
  const answer = { type: "loss_answer", requestId: randomUUID(), result };
  return LossAnswerSchema.safeParse(answer).success;
}

describe("LossAnswerSchema", () => {
  it.each([
    LOSS,
    { ...LOSS, repositories: [], looseFiles: 0 },
    { kind: "failed", reason: "too_long" },
  ])("accepts %o", (result) => {
    expect(isAccepted(result)).toBe(true);
  });

  it.each([
    { ...LOSS, repositories: Array(CHANGED_REPOSITORIES_MAX + 1).fill(REPOSITORY) },
    { ...LOSS, repositories: [{ path: "a".repeat(CHANGED_PATH_MAX_LENGTH + 1) }] },
    { ...LOSS, repositories: [{ path: "", counts: { uncommittedFiles: 3 } }] },
    { ...LOSS, looseFiles: -1 },
    { kind: "failed", reason: "fatal: not a git repository" },
  ])("refuses what goes over its limits, or is not of the contract", (result) => {
    expect(isAccepted(result)).toBe(false);
  });
});
