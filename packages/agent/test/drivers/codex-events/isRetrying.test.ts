import { describe, expect, it } from "vitest";

import { codexDelta, codexError, followedEvents } from "../../helpers.ts";

describe("CodexEvents.isRetrying", () => {
  it("is true from an error after which Codex tries again to the next event of the turn", () => {
    const events = followedEvents();
    expect(events.isRetrying).toBe(false);
    events.receive("error", codexError(true));
    expect(events.isRetrying).toBe(true);
    events.receive("error", codexError(true));
    events.receive("account/updated", { authMode: "chatgpt" });
    events.receive("thread/status/changed", { threadId: "thread-1", status: { type: "active" } });
    events.receive("item/agentMessage/delta", { ...codexDelta("one", "a"), threadId: "other" });
    expect(events.isRetrying).toBe(true);
    events.receive("item/agentMessage/delta", codexDelta("one", "a"));
    expect(events.isRetrying).toBe(false);
  });

  it("is false after an error for which Codex does not try again, and after the end", () => {
    const events = followedEvents();
    events.receive("error", codexError(true));
    events.receive("error", codexError(false));
    expect(events.isRetrying).toBe(false);
    events.receive("error", codexError(true));
    events.end({ kind: "stopped" });
    expect(events.isRetrying).toBe(false);
  });
});
