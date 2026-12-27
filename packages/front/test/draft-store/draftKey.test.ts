import { describe, expect, it } from "vitest";

import { draftKey, NEW_CONVERSATION_DRAFT } from "../../src/lib/draft-store.ts";
import { CONVERSATION_ID, DRAFT_KEY } from "../helpers.ts";

describe("draftKey", () => {
  it("gives each conversation its own entry", () => {
    expect(draftKey(CONVERSATION_ID)).toBe(DRAFT_KEY);
  });

  it("gives the new conversation an entry too", () => {
    expect(draftKey(NEW_CONVERSATION_DRAFT)).toBe("shepod.draft.new");
  });
});
