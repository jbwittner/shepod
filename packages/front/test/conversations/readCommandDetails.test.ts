import { describe, expect, it } from "vitest";

import { readCommandDetails } from "../../src/lib/conversations.ts";
import {
  answering,
  COMMAND_DETAILS,
  COMMAND_PATH,
  CONVERSATION_ID,
  unreachable,
} from "../helpers.ts";

describe("readCommandDetails", () => {
  it("gives what the core kept of the command that starts with this event", async () => {
    const core = answering(200, COMMAND_DETAILS);
    expect(await readCommandDetails(CONVERSATION_ID, 3, core.fetcher)).toEqual(COMMAND_DETAILS);
    expect(core.sent).toEqual([{ path: COMMAND_PATH, method: "GET", body: undefined }]);
  });

  it("asks for the id as one part of the path, whatever it holds", async () => {
    const core = answering(404);
    await readCommandDetails("../session?x", 3, core.fetcher);
    expect(core.sent[0]?.path).toBe("/api/conversations/..%2Fsession%3Fx/commands/3");
  });

  it("is undefined when the core does not answer, refuses or breaks the contract", async () => {
    for (const fetcher of [
      unreachable(),
      answering(503, {}).fetcher,
      answering(404).fetcher,
      answering(200, { output: "text" }).fetcher,
    ]) {
      expect(await readCommandDetails(CONVERSATION_ID, 3, fetcher)).toBeUndefined();
    }
  });
});
