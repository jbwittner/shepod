import type { CommandStart } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { type EventContent, shownContentOf } from "../../../src/conversations/event-content.ts";
import { turnAttachment, withoutDigest } from "../../helpers.ts";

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

  it("keeps what says that a tool is a step of a sub-agent, and how many are missing", () => {
    const started: EventContent = {
      kind: "tool_started",
      toolUseId: "t1",
      name: "Bash",
      summary: "ls",
      parentToolUseId: "p1",
    };
    const finished: EventContent = {
      kind: "tool_finished",
      toolUseId: "t1",
      isError: true,
      parentToolUseId: "p1",
      omittedSteps: 2,
    };
    expect(shownContentOf({ ...started, details })).toStrictEqual(started);
    expect(shownContentOf({ ...finished, details: {} })).toStrictEqual(finished);
  });

  it("shows the files of a message without their digest, and none when it has none", () => {
    const attachment = turnAttachment();
    const message = { kind: "user_message", text: "See it." } as const;
    expect(shownContentOf({ ...message, attachments: [attachment] })).toStrictEqual({
      ...message,
      attachments: [withoutDigest(attachment)],
    });
    expect(shownContentOf(message)).toStrictEqual(message);
  });

  it("gives any other content back", () => {
    const content: EventContent = { kind: "text", text: "details" };
    expect(shownContentOf(content)).toBe(content);
  });
});
