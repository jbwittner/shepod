import { describe, expect, it } from "vitest";

import {
  answering,
  answeringInTurn,
  CONVERSATION_ID,
  FakeConversationPage,
  FIRST_TURN,
  RUNNING_TURN,
  SECOND_TURN,
  SlowCore,
} from "../helpers.ts";

const STOP_PATH = `/api/conversations/${CONVERSATION_ID}/stop`;

describe("OpenConversation.stop", () => {
  it("says that the turn is being stopped, even once the core accepted, until it ends", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(RUNNING_TURN);
    const { view } = shown.page;
    const stopping = shown.conversation.stop(FIRST_TURN);
    expect(shown.page.stopState).toEqual({ turnId: FIRST_TURN, status: "stopping" });
    await stopping;
    expect(shown.page.stopState).toEqual({ turnId: FIRST_TURN, status: "stopping" });
    expect(shown.page.view).toBe(view);
    const body = JSON.stringify({ turnId: FIRST_TURN });
    expect(core.sent).toEqual([{ path: STOP_PATH, method: "POST", body }]);
  });

  it("asks only once for the same turn", async () => {
    const core = answering(202);
    const shown = new FakeConversationPage(core.fetcher);
    await Promise.all([shown.conversation.stop(FIRST_TURN), shown.conversation.stop(FIRST_TURN)]);
    expect(core.sent).toHaveLength(1);
  });

  it("says that the core refused, and can then ask again", async () => {
    const core = answeringInTurn([{ status: 500 }, { status: 202 }]);
    const shown = new FakeConversationPage(core.fetcher);
    await shown.conversation.stop(FIRST_TURN);
    expect(shown.page.stopState).toEqual({ turnId: FIRST_TURN, status: "refused" });
    await shown.conversation.stop(FIRST_TURN);
    expect(shown.page.stopState).toEqual({ turnId: FIRST_TURN, status: "stopping" });
  });

  it("ignores a late refusal about an earlier turn", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    const earlier = shown.conversation.stop(FIRST_TURN);
    const current = shown.conversation.stop(SECOND_TURN);
    await core.answer(STOP_PATH, {}, "oldest", 500);
    await earlier;
    expect(shown.page.stopState).toEqual({ turnId: SECOND_TURN, status: "stopping" });
    await core.answer(STOP_PATH, {}, "oldest", 202);
    await current;
  });
});
