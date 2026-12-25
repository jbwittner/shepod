import { describe, expect, it } from "vitest";

import { codexDelta, codexEnd, codexParams, followedEvents, madeUpLogin } from "../../helpers.ts";

describe("CodexEvents.end", () => {
  it("gives the text held back, closes the open tools as failed, then ends without the tokens", () => {
    const { accessToken } = madeUpLogin("end", 1);
    const events = followedEvents([accessToken]);
    const item = { type: "commandExecution", id: "tool", command: "sleep 60" };
    events.receive("item/started", codexParams({ item }));
    events.receive("item/agentMessage/delta", codexDelta("one", `Text ${accessToken.slice(0, 5)}`));
    expect(events.end({ kind: "failed", message: `lost ${accessToken}` })).toEqual([
      { kind: "text_delta", text: accessToken.slice(0, 5) },
      { kind: "tool_finished", toolUseId: "tool", isError: true },
      { kind: "failed", message: "lost <token>" },
    ]);
  });

  it("works for a turn that never began, and ends it once", () => {
    const events = followedEvents();
    expect(events.end({ kind: "stopped" })).toEqual([{ kind: "stopped" }]);
    expect(events.end({ kind: "completed" })).toEqual([]);
    expect(events.receive("turn/completed", codexEnd("completed"))).toEqual([]);
  });
});
