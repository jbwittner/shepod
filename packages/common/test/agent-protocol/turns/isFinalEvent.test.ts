import { describe, expect, it } from "vitest";

import { type AgentEvent, isFinalEvent } from "../../../src/index.ts";

const cases: [AgentEvent, boolean][] = [
  [{ kind: "text_delta", text: "Hello" }, false],
  [{ kind: "tool_started", toolUseId: "1", name: "Bash", summary: "" }, false],
  [{ kind: "tool_finished", toolUseId: "1", isError: true }, false],
  [{ kind: "context_lost" }, false],
  [{ kind: "model_used", model: "claude-sonnet-5-5" }, false],
  [{ kind: "completed" }, true],
  [{ kind: "stopped" }, true],
  [{ kind: "failed", message: "No." }, true],
];

describe("isFinalEvent", () => {
  it.each(cases)("tells whether %o ends its turn: %s", (event, isFinal) => {
    expect(isFinalEvent(event)).toBe(isFinal);
  });
});
