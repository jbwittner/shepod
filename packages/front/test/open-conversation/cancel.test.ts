import { describe, expect, it } from "vitest";

import {
  answering,
  answeringInTurn,
  CONVERSATION_ID,
  eventOf,
  FakeConversationPage,
  QUEUE,
  SECOND_TURN,
  SlowCore,
} from "../helpers.ts";

const CANCEL_PATH = `/api/conversations/${CONVERSATION_ID}/cancel`;
const CANCELLED = eventOf(4, { kind: "turn_cancelled", turnId: SECOND_TURN });
const STARTED_REFUSAL = {
  code: "turn_not_waiting",
  message: "This message has started: stop the turn instead.",
};

describe("OpenConversation.cancel", () => {
  it("cancels the message, and never gives its text back", async () => {
    const core = answering(204);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    const cancelling = shown.conversation.cancel(SECOND_TURN);
    expect(shown.page.cancels).toEqual([{ turnId: SECOND_TURN, isEdit: false }]);
    await cancelling;
    shown.source.send(4, CANCELLED);
    const body = JSON.stringify({ turnId: SECOND_TURN });
    expect(core.sent).toEqual([{ path: CANCEL_PATH, method: "POST", body }]);
    expect(shown.takenBack).toEqual([]);
  });

  it("gives no text back either after an edit that was refused", async () => {
    const core = answeringInTurn([{ status: 503 }, { status: 204 }]);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    await shown.conversation.cancel(SECOND_TURN);
    shown.source.send(4, CANCELLED);
    expect(shown.takenBack).toEqual([]);
  });

  it("asks only once, also between the answer and the event", async () => {
    const core = answering(204);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    const { conversation } = shown;
    await Promise.all([conversation.cancel(SECOND_TURN), conversation.cancel(SECOND_TURN)]);
    await conversation.cancel(SECOND_TURN);
    expect(core.sent).toHaveLength(1);
  });

  it("says why the core refused until it is asked again", async () => {
    const core = answeringInTurn([{ status: 409, body: STARTED_REFUSAL }, { status: 204 }]);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.cancel(SECOND_TURN);
    expect(shown.page.cancelRefusal).toBe(STARTED_REFUSAL.message);
    expect(shown.page.cancels).toEqual([]);
    const cancelling = shown.conversation.cancel(SECOND_TURN);
    expect(shown.page.cancelRefusal).toBeUndefined();
    await cancelling;
  });

  it("shows no refusal for a message that another tab cancelled, even before it is drawn", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    const cancelling = shown.conversation.cancel(SECOND_TURN);
    shown.source.send(4, CANCELLED);
    await core.answer(CANCEL_PATH, STARTED_REFUSAL, "oldest", 409);
    await cancelling;
    expect(shown.page.cancelRefusal).toBeUndefined();
  });
});
