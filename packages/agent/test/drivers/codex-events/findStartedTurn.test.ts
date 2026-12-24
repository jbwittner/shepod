import { describe, expect, it } from "vitest";

import { CodexEvents } from "../../../src/drivers/codex-events.ts";
import { CODEX_TURN } from "../../helpers.ts";

describe("CodexEvents.findStartedTurn", () => {
  it("gives the last turn that this thread started before the turn was known", () => {
    const events = new CodexEvents(() => []);
    const { threadId } = CODEX_TURN;
    expect(events.findStartedTurn(threadId)).toBeUndefined();
    for (const [thread, id] of [
      [threadId, "turn-0"],
      [threadId, "turn-1"],
      ["other", "turn-2"],
    ]) {
      events.receive("turn/started", { threadId: thread, turn: { id } });
    }
    events.receive("turn/started", undefined);
    expect(events.findStartedTurn(threadId)).toBe("turn-1");
  });
});
