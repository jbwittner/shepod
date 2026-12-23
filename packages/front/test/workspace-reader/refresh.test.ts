import type { Conversation } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import type { Fetcher } from "../../src/lib/session.ts";
import { type WorkspaceLists, WorkspaceReader } from "../../src/lib/workspace-reader.ts";
import { conversationOf, readerOf } from "../helpers.ts";

const AGENT = { name: "demo", state: "online", models: [] };
const READY = { status: 200, body: { status: "ready" } };
const AGENTS = { status: 200, body: { agents: [AGENT] } };
const FAILED = { status: 503, body: {} };

/** The answer that lists this conversation. */
function listing(conversation: Conversation): { status: number; body: unknown } {
  return { status: 200, body: { conversations: [conversation] } };
}

describe("WorkspaceReader.refresh", () => {
  it("gives the core's state and both lists", async () => {
    const conversation = conversationOf();
    const { reader, shown } = readerOf({
      "/readyz": READY,
      "/api/agents": AGENTS,
      "/api/conversations": listing(conversation),
    });
    await reader.refresh();
    expect(shown).toEqual([{ core: "ready", agents: [AGENT], conversations: [conversation] }]);
  });

  it("keeps a list the core does not give, and stays when the session goes on", async () => {
    const conversation = conversationOf();
    const answers = {
      "/readyz": READY,
      "/api/agents": AGENTS,
      "/api/conversations": listing(conversation),
      "/api/session": FAILED,
    };
    const { reader, shown, signedOut } = readerOf(answers);
    await reader.refresh();
    Object.assign(answers, {
      "/readyz": { status: 503, body: { status: "database_unavailable" } },
      "/api/agents": FAILED,
      "/api/conversations": FAILED,
    });
    await reader.refresh();
    expect(shown.at(-1)).toEqual({
      core: "database unavailable",
      agents: [AGENT],
      conversations: [conversation],
    });
    expect(shown).toHaveLength(2);
    expect(signedOut.count).toBe(0);
  });

  it("says that the session has ended when the core refuses the lists for it", async () => {
    const refused = { status: 401 };
    const { reader, signedOut } = readerOf({
      "/readyz": READY,
      "/api/agents": refused,
      "/api/conversations": refused,
      "/api/session": refused,
    });
    await reader.refresh();
    expect(signedOut.count).toBe(1);
  });

  it("drops an answer older than the one shown, and shows a newer one that comes after it", async () => {
    const pending: (() => void)[] = [];
    const titles = ["first", "second", "third"];
    const shown: WorkspaceLists[] = [];
    let asked = 0;
    // Each read waits for the test before its conversations come, so that the test orders them.
    const fetcher: Fetcher = async (path) => {
      let body: unknown = { status: "ready" };
      if (path === "/api/agents") {
        body = { agents: [] };
      } else if (path === "/api/conversations") {
        body = { conversations: [conversationOf({ title: titles[asked] ?? "" })] };
        asked += 1;
        await new Promise<void>((resolve) => {
          pending.push(resolve);
        });
      }
      return new Response(JSON.stringify(body));
    };
    const reader = new WorkspaceReader({
      fetcher,
      onRead: (lists) => {
        shown.push(lists);
      },
      onSignedOut: () => Promise.resolve(),
    });
    const reads = [reader.refresh(), reader.refresh(), reader.refresh()];
    for (const index of [1, 0, 2]) {
      pending[index]?.();
      await reads[index];
    }
    expect(shown.map((lists) => lists.conversations[0]?.title)).toEqual(["second", "third"]);
  });
});
