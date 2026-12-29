import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import {
  answering,
  answeringInTurn,
  attachmentOf,
  CONVERSATION_ID,
  eventOf,
  FakeConversationPage,
  FIRST_TURN,
  QUEUE,
  RUNNING_TURN,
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

  it("gives the files of the message back with its text", async () => {
    const shown = new FakeConversationPage(answering(204).fetcher);
    const attachments = [attachmentOf()];
    const waiting = { kind: "user_message", turnId: SECOND_TURN, text: "See it" } as const;
    shown.followWith([...RUNNING_TURN, { ...waiting, attachments }]);
    await shown.conversation.edit(SECOND_TURN);
    expect(shown.takenBackFiles).toEqual([attachments]);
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

  it("gives the text back on reopening when the answer was lost after the conversation was left", async () => {
    const cancels = new PendingCancels();
    const left = new FakeConversationPage(unreachable(), CONVERSATION_ID, cancels);
    const close = left.followWith(QUEUE);
    const editing = left.conversation.edit(SECOND_TURN);
    close();
    await editing;
    const reopened = new FakeConversationPage(unreachable(), CONVERSATION_ID, cancels);
    reopened.followWith([...QUEUE, { kind: "turn_cancelled", turnId: SECOND_TURN }]);
    expect(left.takenBack).toEqual([]);
    expect(reopened.takenBack).toEqual(["Then dry it"]);
  });

  it.each(["answer", "event"] as const)(
    "refuses a second click in the page opened again, and gives the text once, the %s first",
    async (first) => {
      const cancels = new PendingCancels();
      const core = new SlowCore();
      const left = new FakeConversationPage(core.fetcher, CONVERSATION_ID, cancels);
      const close = left.followWith(QUEUE);
      const editing = left.conversation.edit(SECOND_TURN);
      close();
      const reopened = new FakeConversationPage(core.fetcher, CONVERSATION_ID, cancels);
      reopened.followWith(QUEUE);
      expect(reopened.page.cancels).toEqual([{ turnId: SECOND_TURN, isEdit: true }]);
      await reopened.conversation.cancel(SECOND_TURN);
      if (first === "event") {
        reopened.source.send(4, CANCELLED);
      }
      // One answer is enough: a second request would still wait.
      await core.answer(CANCEL_PATH, undefined, "oldest", 204);
      await editing;
      if (first === "answer") {
        expect(reopened.page.cancels).toEqual([{ turnId: SECOND_TURN, isEdit: true }]);
        reopened.source.send(4, CANCELLED);
      }
      expect([...left.takenBack, ...reopened.takenBack]).toEqual(["Then dry it"]);
      expect(reopened.page.cancels).toEqual([]);
    },
  );

  it("frees the buttons of the page opened again when the core refuses", async () => {
    const cancels = new PendingCancels();
    const core = new SlowCore();
    const left = new FakeConversationPage(core.fetcher, CONVERSATION_ID, cancels);
    const close = left.followWith(QUEUE);
    const editing = left.conversation.edit(SECOND_TURN);
    close();
    const reopened = new FakeConversationPage(core.fetcher, CONVERSATION_ID, cancels);
    reopened.followWith(QUEUE);
    await core.answer(CANCEL_PATH, undefined, "oldest", 503);
    await editing;
    expect(reopened.page.cancels).toEqual([]);
  });

  it.each([
    [401, undefined],
    [404, undefined],
    [409, STARTED_REFUSAL],
  ])("gives nothing back after a %i when the message is cancelled later", async (status, body) => {
    const shown = new FakeConversationPage(answering(status, body).fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    shown.source.send(4, CANCELLED);
    expect(shown.takenBack).toEqual([]);
  });

  it("says that the text comes from the edit, whether the answer or the event gives it", async () => {
    const answered = new FakeConversationPage(answering(204).fetcher);
    answered.followWith(QUEUE);
    await answered.conversation.edit(SECOND_TURN);
    const lost = new FakeConversationPage(unreachable());
    lost.followWith(QUEUE);
    await lost.conversation.edit(SECOND_TURN);
    lost.source.send(4, CANCELLED);
    expect([...answered.areFromStop, ...lost.areFromStop]).toEqual([false, false]);
  });

  it("takes an unclear refusal away as soon as the message starts", async () => {
    const shown = new FakeConversationPage(unreachable());
    shown.followWith(QUEUE);
    await shown.conversation.edit(SECOND_TURN);
    shown.source.send(4, eventOf(4, { kind: "turn_completed", turnId: FIRST_TURN }));
    expect(shown.page.cancelRefusal).toBe(NOT_CANCELLED);
    shown.source.send(5, eventOf(5, { kind: "turn_started", turnId: SECOND_TURN }));
    expect(shown.page.cancelRefusal).toBeUndefined();
  });

  it("does not show an unclear refusal that comes once the message has started", async () => {
    const core = new SlowCore();
    const shown = new FakeConversationPage(core.fetcher);
    shown.followWith(QUEUE);
    const editing = shown.conversation.edit(SECOND_TURN);
    shown.source.send(4, eventOf(4, { kind: "turn_completed", turnId: FIRST_TURN }));
    shown.source.send(5, eventOf(5, { kind: "turn_started", turnId: SECOND_TURN }));
    await core.answer(CANCEL_PATH, {}, "oldest", 503);
    await editing;
    expect(shown.page.cancelRefusal).toBeUndefined();
  });
});
