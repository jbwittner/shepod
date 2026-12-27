import { describe, expect, it } from "vitest";

import { detailsOf } from "../../../src/conversations/event-content.ts";
import { commandEnd, commandStart } from "../../helpers.ts";

describe("detailsOf", () => {
  it("puts together the command and its end, if it has one", () => {
    const command = { start: "ls", omitted: 0, end: "" };
    const output = { start: "a", omitted: 0, end: "" };
    const start = commandStart("t", "ls");
    expect(detailsOf(start, commandEnd("t", "a"))).toEqual({ command, output, exitCode: 0 });
    expect(detailsOf(start, undefined)).toEqual({ command });
  });

  it("is empty for a tool without details, and undefined for what starts no tool", () => {
    const start = { kind: "tool_started", toolUseId: "t", name: "Bash", summary: "ls" } as const;
    expect(detailsOf(start, undefined)).toStrictEqual({});
    expect(detailsOf(commandEnd("t", "a"), undefined)).toBeUndefined();
  });
});
