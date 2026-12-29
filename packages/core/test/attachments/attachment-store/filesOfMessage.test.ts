import { ATTACHMENTS_SIZE_MAX } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { filesOfMessage } from "../../../src/attachments/attachment-store.ts";
import { turnAttachment } from "../../helpers.ts";

const CONVERSATION_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const OTHER_ID = "11111111-1111-4111-8111-111111111111";

describe("filesOfMessage", () => {
  it("gives the files in the order of the message, new ones and those of its conversation", () => {
    const first = turnAttachment();
    const second = turnAttachment();
    const found = [
      { attachment: first, conversationId: null },
      { attachment: second, conversationId: CONVERSATION_ID },
    ];
    expect(filesOfMessage([second.id, first.id], found, CONVERSATION_ID)).toEqual([second, first]);
  });

  it("refuses the message when a file is unknown", () => {
    const refusal = expect.objectContaining({ reason: "missing" }) as Error;
    expect(() => filesOfMessage([OTHER_ID], [], CONVERSATION_ID)).toThrow(refusal);
  });

  it("names the file that belongs to another conversation, but not in the words of the error", () => {
    const attachment = turnAttachment({ name: "private.log" });
    const found = [{ attachment, conversationId: OTHER_ID }];
    const refusal = expect.objectContaining({
      reason: "elsewhere",
      fileName: "private.log",
      message: expect.not.stringContaining("private") as string,
    }) as Error;
    expect(() => filesOfMessage([attachment.id], found, CONVERSATION_ID)).toThrow(refusal);
  });

  it("bounds the size of all the files", () => {
    const half = { size: ATTACHMENTS_SIZE_MAX / 2 };
    const files = [turnAttachment(half), turnAttachment(half), turnAttachment({ size: 1 })];
    const found = files.map((attachment) => ({ attachment, conversationId: null }));
    const [first = "", second = "", third = ""] = files.map((file) => file.id);
    expect(filesOfMessage([first, second], found, CONVERSATION_ID)).toHaveLength(2);
    expect(() => filesOfMessage([first, second, third], found, CONVERSATION_ID)).toThrow(
      expect.objectContaining({ reason: "too_large" }) as Error,
    );
  });
});
