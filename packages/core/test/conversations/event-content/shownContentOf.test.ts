import type { CommandStart } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { type EventContent, shownContentOf } from "../../../src/conversations/event-content.ts";

const details: CommandStart = { command: { start: "ls", omitted: 0, end: "" } };

describe("shownContentOf", () => {
  it("leaves out the details of a command, at its start and at its end", () => {
    const started: EventContent = {
      kind: "tool_started",
      toolUseId: "t1",
      name: "Bash",
      summary: "ls",
    };
    const finished: EventContent = { kind: "tool_finished", toolUseId: "t1", isError: true };
    expect(shownContentOf({ ...started, details })).toStrictEqual(started);
    expect(shownContentOf({ ...finished, details: { exitCode: 1 } })).toStrictEqual(finished);
  });

  it("gives any other content back", () => {
    const content: EventContent = { kind: "text", text: "details" };
    expect(shownContentOf(content)).toBe(content);
  });
});
