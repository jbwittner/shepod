import { describe, expect, it } from "vitest";

import { shownConversation } from "../../src/lib/open-conversation.ts";
import { CONVERSATION_ID, conversationOf, OTHER_CONVERSATION_ID } from "../helpers.ts";

const LISTED = conversationOf({ title: "Listed" });
const OTHER = conversationOf({ id: OTHER_CONVERSATION_ID });
const READ = conversationOf({ title: "Read apart" });

describe("shownConversation", () => {
  it("prefers the conversation of the list, which is read again", () => {
    expect(shownConversation(CONVERSATION_ID, [OTHER, LISTED], READ)).toBe(LISTED);
  });

  it("gives the one read apart when the list does not hold it", () => {
    expect(shownConversation(CONVERSATION_ID, [OTHER], READ)).toBe(READ);
  });

  it("gives nothing until one of them is known", () => {
    expect(shownConversation(CONVERSATION_ID, [OTHER], undefined)).toBeUndefined();
  });
});
