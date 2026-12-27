import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import { CONVERSATION_ID, SECOND_TURN } from "../helpers.ts";

describe("PendingCancels.follow", () => {
  it("calls back at each change, until it is told to stop", () => {
    const cancels = new PendingCancels();
    const counts: number[] = [];
    const stop = cancels.follow(() => {
      counts.push(cancels.awaited(CONVERSATION_ID).length);
    });
    const edit = cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    cancels.refuse(edit, "unclear");
    expect(counts).toEqual([1, 0]);
    stop();
    cancels.ask(CONVERSATION_ID, SECOND_TURN, true);
    expect(counts).toEqual([1, 0]);
  });
});
