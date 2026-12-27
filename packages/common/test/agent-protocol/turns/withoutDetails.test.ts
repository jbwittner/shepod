import { describe, expect, it } from "vitest";

import { type AgentEvent, withoutDetails } from "../../../src/index.ts";

describe("withoutDetails", () => {
  it("removes the details of a command, at its start and at its end", () => {
    const command = { start: "echo hello", omitted: 0, end: "" };
    const started: AgentEvent = {
      kind: "tool_started",
      toolUseId: "t",
      name: "Bash",
      summary: "echo hello",
    };
    const finished: AgentEvent = { kind: "tool_finished", toolUseId: "t", isError: true };
    expect(withoutDetails({ ...started, details: { command } })).toStrictEqual(started);
    expect(withoutDetails({ ...finished, details: { exitCode: 1 } })).toStrictEqual(finished);
  });

  it("keeps what says that a tool is a step of a sub-agent, and how many are missing", () => {
    const started: AgentEvent = {
      kind: "tool_started",
      toolUseId: "t",
      name: "Bash",
      summary: "ls",
      parentToolUseId: "p",
    };
    const finished: AgentEvent = {
      kind: "tool_finished",
      toolUseId: "t",
      isError: true,
      parentToolUseId: "p",
      omittedSteps: 2,
    };
    expect(withoutDetails({ ...started, details: {} })).toStrictEqual(started);
    expect(withoutDetails({ ...finished, details: {} })).toStrictEqual(finished);
  });

  it("gives any other event back", () => {
    const event: AgentEvent = { kind: "text_delta", text: "details" };
    expect(withoutDetails(event)).toBe(event);
  });
});
