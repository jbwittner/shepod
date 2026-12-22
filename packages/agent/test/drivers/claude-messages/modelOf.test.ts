import { describe, expect, it } from "vitest";

import { modelOf } from "../../../src/drivers/claude-messages.ts";
import {
  claudeMessage,
  messageStart,
  readRecording,
  resultMessage,
  textDelta,
} from "../../helpers.ts";

describe("modelOf", () => {
  it("gives the model of a streamed answer from its first message", () => {
    expect(modelOf(messageStart("one"))).toBe("one");
  });

  it("gives the model of a whole message", () => {
    expect(modelOf(claudeMessage({ type: "assistant", message: { model: "one" } }))).toBe("one");
  });

  it("gives nothing for a sub-agent's message", () => {
    expect(modelOf(messageStart("one", "tool-1"))).toBe("");
  });

  it("gives nothing when no model answered, as for a refused token", () => {
    expect(
      readRecording("invalid-token")
        .map((message) => modelOf(message))
        .join(""),
    ).toBe("");
  });

  it("gives nothing for a message that names no model", () => {
    expect(modelOf(textDelta("Hi"))).toBe("");
    expect(modelOf(resultMessage())).toBe("");
  });
});
