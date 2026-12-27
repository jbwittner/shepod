import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  CHANGED_FILES_MAX,
  ChangesAnswerSchema,
  DIFF_TEXT_MAX_LENGTH,
  LOOSE_FILES_MAX,
} from "../../../src/index.ts";

const FILE = {
  path: "a.ts",
  kind: "modified",
  isUncommitted: true,
  lines: { added: 1, deleted: 0 },
};
const REPOSITORY = {
  path: "",
  branch: "fix",
  base: "origin/main",
  comparedWith: "origin",
  files: [FILE],
  omittedFiles: 0,
};
const LIST = {
  kind: "list",
  repositories: [REPOSITORY],
  omittedRepositories: 0,
  looseFiles: ["notes.md"],
  omittedLooseFiles: 0,
  isSearchCut: false,
};

/** Whether the contract accepts an answer that holds this result. */
function isAccepted(result: unknown): boolean {
  const answer = { type: "changes_answer", requestId: randomUUID(), result };
  return ChangesAnswerSchema.safeParse(answer).success;
}

describe("ChangesAnswerSchema", () => {
  it.each([
    LIST,
    { ...LIST, repositories: [{ path: "broken", files: [], omittedFiles: 0 }] },
    { kind: "diff", text: "", isCut: false },
    { kind: "failed", reason: "too_long" },
  ])("accepts %o", (result) => {
    expect(isAccepted(result)).toBe(true);
  });

  it.each([
    { ...LIST, repositories: [{ ...REPOSITORY, files: Array(CHANGED_FILES_MAX + 1).fill(FILE) }] },
    { ...LIST, looseFiles: Array(LOOSE_FILES_MAX + 1).fill("a") },
    { kind: "diff", text: "a".repeat(DIFF_TEXT_MAX_LENGTH + 1), isCut: true },
    { kind: "failed", reason: "fatal: not a git repository" },
  ])("refuses what goes over its limits, or is not of the contract", (result) => {
    expect(isAccepted(result)).toBe(false);
  });
});
