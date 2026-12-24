import { describe, expect, it } from "vitest";

import { CodexEvents } from "../../../src/drivers/codex-events.ts";
import { CODEX_TURN, codexDelta, codexEnd } from "../../helpers.ts";

describe("CodexEvents.begin", () => {
  it("names the model that answers", () => {
    expect(new CodexEvents(() => []).begin(CODEX_TURN)).toEqual([
      { kind: "model_used", model: "gpt-6.3-astra" },
    ]);
  });

  it("gives what came before the turn was known, and only what belongs to it", () => {
    const events = new CodexEvents(() => []);
    const early = codexDelta("one", "Early");
    expect(events.receive("item/agentMessage/delta", early)).toEqual([]);
    events.receive("item/agentMessage/delta", { ...early, threadId: "other" });
    events.receive("item/agentMessage/delta", { ...early, turnId: "other" });
    events.receive("turn/completed", codexEnd("completed"));
    expect(events.begin(CODEX_TURN)).toEqual([
      { kind: "model_used", model: "gpt-6.3-astra" },
      { kind: "text_delta", text: "Early" },
      { kind: "completed" },
    ]);
  });
});
