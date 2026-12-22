import { type AgentEvent, AgentEventSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { fitEvent } from "../../../src/turns/fit-event.ts";

describe("fitEvent", () => {
  it("keeps an event that already fits", () => {
    const events: AgentEvent[] = [
      { kind: "text_delta", text: "\n" },
      { kind: "tool_started", toolUseId: "1", name: "Bash", summary: "" },
      { kind: "tool_finished", toolUseId: "1", isError: true },
      { kind: "context_lost" },
      { kind: "model_used", model: "claude-sonnet-5-5" },
      { kind: "completed" },
      { kind: "stopped" },
      { kind: "failed", message: "No." },
    ];
    expect(events.flatMap((event) => fitEvent(event))).toEqual(events);
  });

  it("splits a long text without breaking an emoji, losing nothing", () => {
    const text = `${"a".repeat(15_999)}😀${"b".repeat(16_000)}`;
    const texts = fitEvent({ kind: "text_delta", text }).map(
      (event) => event.kind === "text_delta" && event.text,
    );
    expect(texts).toEqual(["a".repeat(15_999), `😀${"b".repeat(15_998)}`, "bb"]);
  });

  it("cuts a model's long name", () => {
    expect(fitEvent({ kind: "model_used", model: "m".repeat(200) })).toEqual([
      { kind: "model_used", model: "m".repeat(128) },
    ]);
  });

  it("gives nothing for an empty text", () => {
    expect(fitEvent({ kind: "text_delta", text: "" })).toEqual([]);
  });

  it("cuts a tool's name and summary, and its id the same way when it ends", () => {
    const toolUseId = "i".repeat(200);
    const started = { kind: "tool_started", toolUseId, name: "n".repeat(200) } as const;
    expect(fitEvent({ ...started, summary: "s".repeat(300) })).toEqual([
      {
        kind: "tool_started",
        toolUseId: "i".repeat(128),
        name: "n".repeat(128),
        summary: "s".repeat(200),
      },
    ]);
    expect(fitEvent({ kind: "tool_finished", toolUseId, isError: false })).toEqual([
      { kind: "tool_finished", toolUseId: "i".repeat(128), isError: false },
    ]);
  });

  it("names a tool without a name or an id, the same way when it ends", () => {
    expect(fitEvent({ kind: "tool_started", toolUseId: "", name: "", summary: "" })).toEqual([
      { kind: "tool_started", toolUseId: "unknown", name: "unknown", summary: "" },
    ]);
    expect(fitEvent({ kind: "tool_finished", toolUseId: "", isError: false })).toEqual([
      { kind: "tool_finished", toolUseId: "unknown", isError: false },
    ]);
  });

  it("cuts a long failure message and replaces a blank one", () => {
    expect(fitEvent({ kind: "failed", message: "m".repeat(3_000) })).toEqual([
      { kind: "failed", message: "m".repeat(2_000) },
    ]);
    expect(fitEvent({ kind: "failed", message: " \n" })).toEqual([
      { kind: "failed", message: "The agent failed without saying why." },
    ]);
  });

  it("drops the fields the contract does not know, which the core would refuse", () => {
    const events: AgentEvent[] = [
      { kind: "text_delta", text: "a" },
      { kind: "tool_started", toolUseId: "1", name: "Bash", summary: "" },
      { kind: "tool_finished", toolUseId: "1", isError: false },
      { kind: "context_lost" },
      { kind: "completed" },
      { kind: "stopped" },
      { kind: "failed", message: "No." },
    ];
    for (const event of events) {
      const withExtra: AgentEvent = Object.assign({ sessionId: "x" }, event);
      const fitted = fitEvent(withExtra);
      expect(fitted).toEqual([event]);
      expect(fitted.every((each) => AgentEventSchema.safeParse(each).success)).toBe(true);
    }
  });

  it.each([
    { kind: "text_delta" },
    { kind: "text_delta", text: ["a"] },
    { kind: "text_delta", text: 5 },
    { kind: "tool_finished", toolUseId: "1", isError: "yes" },
    { kind: "failed" },
    { kind: "other" },
    undefined,
  ])("throws on %o, which is not an event", (event: unknown) => {
    expect(() => fitEvent(event as AgentEvent)).toThrow();
  });
});
