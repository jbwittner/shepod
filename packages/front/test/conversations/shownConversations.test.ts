import { describe, expect, it } from "vitest";

import { shownConversations } from "../../src/lib/conversations.ts";
import { conversationOf } from "../helpers.ts";

const WAITING = conversationOf({ title: "Waiting", state: "waiting" });
const OTHER_WAITING = conversationOf({ title: "Also waiting", state: "waiting" });
const ALL = [
  conversationOf({ title: "Idle" }),
  WAITING,
  conversationOf({ title: "Running", state: "running" }),
  OTHER_WAITING,
];

describe("shownConversations", () => {
  it("gives them all for an agent that is not folded", () => {
    expect(shownConversations(ALL, false)).toEqual(ALL);
  });

  it("gives only those that wait for an answer, in order, for a folded agent", () => {
    expect(shownConversations(ALL, true)).toEqual([WAITING, OTHER_WAITING]);
  });
});
