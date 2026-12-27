import { describe, expect, it } from "vitest";

import {
  answering,
  answeringInTurn,
  CONVERSATION_ID,
  eventOf,
  FakeConversationPage,
  FIRST_TURN,
  QUEUE,
  SECOND_TURN,
  SlowCore,
  unreachable,
} from "../helpers.ts";

const CANCEL_PATH = `/api/conversations/${CONVERSATION_ID}/cancel`;
const CANCELLED = eventOf(4, { kind: "turn_cancelled", turnId: SECOND_TURN });
const STARTED_REFUSAL = {
  code: "turn_not_waiting",
  message: "This message has started: stop the turn instead.",
};
const NOT_CANCELLED = "The core could not cancel this message. Try again in a moment.";

describe("OpenConversation.edit", () => {
  it("gives the text back once when the answer comes before the event", async () => {
    const core = answering(204);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    expect(shown.takenBack).toEqual(["Then dry it"]);
    shown.source.send(4, CANCELLED);
    expect(shown.takenBack).toEqual(["Then dry it"]);
    const body = JSON.stringify({ turnId: SECOND_TURN });
    expect(core.sent).toEqual([{ path: CANCEL_PATH, method: "POST", body }]);
  });

  it("gives the text back once when the event comes first, without waiting for a frame", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    const editing = shown.conversation.edit(SECOND_TURN);
    expect(shown.takenBack).toEqual([]);
    shown.source.send(4, CANCELLED);
    expect(shown.takenBack).toEqual(["Then dry it"]);
    await core.answer(CANCEL_PATH, undefined, "oldest", 204);
    await editing;
    expect(shown.takenBack).toEqual(["Then dry it"]);
  });

  it("says that the message is being edited until it leaves, and asks only once", async () => {
    const core = answering(204);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    const cancels = [{ turnId: SECOND_TURN, isEdit: true }];
    const editing = shown.conversation.edit(SECOND_TURN);
    expect(shown.page.cancels).toEqual(cancels);
    await Promise.all([editing, shown.conversation.cancel(SECOND_TURN)]);
    await shown.conversation.edit(SECOND_TURN);
    expect(shown.page.cancels).toEqual(cancels);
    expect(core.sent).toHaveLength(1);
    expect(shown.takenBack).toEqual(["Then dry it"]);
  });

  it("gives the text back when the event comes but the answer is lost, and shows no refusal", async () => {
    const shown = new FakeConversationPage(unreachable());
    shown.followWith(QUEUE);
    const editing = shown.conversation.edit(SECOND_TURN);
    shown.source.send(4, CANCELLED);
    await editing;
    expect(shown.takenBack).toEqual(["Then dry it"]);
    expect(shown.page.cancelRefusal).toBeUndefined();
  });

  it("gives the text back, and takes the refusal away, when the event follows a lost answer", async () => {
    const shown = new FakeConversationPage(unreachable());
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    expect(shown.page.cancelRefusal).toBe(NOT_CANCELLED);
    expect(shown.page.cancels).toEqual([]);
    expect(shown.takenBack).toEqual([]);
    shown.source.send(4, CANCELLED);
    expect(shown.takenBack).toEqual(["Then dry it"]);
    expect(shown.page.cancelRefusal).toBeUndefined();
  });

  it("gives the text back when a second try is refused because the first one was lost", async () => {
    const core = answeringInTurn([{ status: 504 }, { status: 409, body: STARTED_REFUSAL }]);
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    await shown.conversation.edit(SECOND_TURN);
    expect(core.sent).toHaveLength(2);
    shown.source.send(4, CANCELLED);
    expect(shown.takenBack).toEqual(["Then dry it"]);
    expect(shown.page.cancelRefusal).toBeUndefined();
  });

  it("gives nothing back for a message that started, and says so until its turn ends", async () => {
    const shown = new FakeConversationPage(answering(409, STARTED_REFUSAL).fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    shown.source.send(4, eventOf(4, { kind: "turn_completed", turnId: FIRST_TURN }));
    shown.source.send(5, eventOf(5, { kind: "turn_started", turnId: SECOND_TURN }));
    expect(shown.page.cancelRefusal).toBe(STARTED_REFUSAL.message);
    shown.source.send(6, eventOf(6, { kind: "turn_completed", turnId: SECOND_TURN }));
    expect(shown.page.cancelRefusal).toBeUndefined();
    expect(shown.takenBack).toEqual([]);
  });

  it("gives nothing back again when a reconnection replays the events", async () => {
    const shown = new FakeConversationPage(answering(204).fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    shown.source.send(4, CANCELLED);
    shown.source.drop();
    shown.source.open();
    shown.source.send(4, CANCELLED);
    expect(shown.takenBack).toEqual(["Then dry it"]);
  });

  it("keeps a refusal that came after the end of the turn when the events are replayed", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    const editing = shown.conversation.edit(SECOND_TURN);
    const failed = { kind: "turn_failed", turnId: SECOND_TURN, message: "Agent lost." } as const;
    shown.source.send(4, eventOf(4, failed));
    await core.answer(CANCEL_PATH, STARTED_REFUSAL, "oldest", 409);
    await editing;
    shown.source.send(4, eventOf(4, failed));
    expect(shown.page.cancelRefusal).toBe(STARTED_REFUSAL.message);
  });

  it("still gives the text back once the conversation has been left", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    const close = shown.followWith(QUEUE);
    const editing = shown.conversation.edit(SECOND_TURN);
    close();
    await core.answer(CANCEL_PATH, undefined, "oldest", 204);
    await editing;
    expect(shown.takenBack).toEqual(["Then dry it"]);
  });
});
