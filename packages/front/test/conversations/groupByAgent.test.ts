import type { AgentSummary } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { groupByAgent } from "../../src/lib/conversations.ts";
import { conversationOf } from "../helpers.ts";

const DEMO: AgentSummary = { name: "demo", state: "online", models: [] };
const OTHER: AgentSummary = { name: "other", state: "offline", models: [] };

describe("groupByAgent", () => {
  it("gives each agent its conversations, in the order of the list, even without any", () => {
    const newest = conversationOf({ title: "Newest" });
    const oldest = conversationOf({ title: "Oldest" });
    expect(groupByAgent([DEMO, OTHER], [newest, oldest])).toEqual([
      { name: "demo", agent: DEMO, conversations: [newest, oldest] },
      { name: "other", agent: OTHER, conversations: [] },
    ]);
  });

  it("keeps the conversations of an agent the core no longer knows, after the others", () => {
    const orphan = conversationOf({ agent: "removed" });
    expect(groupByAgent([DEMO], [orphan, orphan])).toEqual([
      { name: "demo", agent: DEMO, conversations: [] },
      { name: "removed", agent: undefined, conversations: [orphan, orphan] },
    ]);
  });
});
