import { describe, expect, it } from "vitest";

import { PendingCancels } from "../../src/lib/pending-cancels.ts";
import {
  answering,
  answeringInTurn,
  CONVERSATION_ID,
  type EventContent,
  eventOf,
  FakeConversationPage,
  FIRST_TURN,
  LONG_QUEUE,
  QUEUE,
  RUNNING_TURN,
  SECOND_TURN,
  SlowCore,
  stoppedMessage,
  THIRD_TURN,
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

  it("gives back the texts of the messages it cancelled, the newest first, without waiting for a frame", async () => {
    const shown = new FakeConversationPage(answering(202).fetcher);
    shown.followWith(LONG_QUEUE);
    const stopping = shown.conversation.stop(FIRST_TURN);
    shown.source.send(5, stoppedMessage(5, THIRD_TURN));
    await stopping;
    shown.source.send(6, stoppedMessage(6, SECOND_TURN));
    // Each one goes before what is written: the oldest ends up first.
    expect(shown.takenBack).toEqual(["Then hang it", "Then dry it"]);
    expect(shown.page.stopState).toEqual({ turnId: FIRST_TURN, status: "stopping" });
  });

  it("gives nothing back in a tab that did not ask for the stop", () => {
    const shown = new FakeConversationPage(answering(202).fetcher);
    shown.followWith(LONG_QUEUE);
    shown.source.send(5, stoppedMessage(5, THIRD_TURN));
    expect(shown.takenBack).toEqual([]);
  });

  it("gives nothing back again when a reconnection replays the events", async () => {
    const shown = new FakeConversationPage(answering(202).fetcher);
    shown.followWith(QUEUE);
    await shown.conversation.stop(FIRST_TURN);
    shown.source.send(4, stoppedMessage(4, SECOND_TURN));
    shown.source.drop();
    shown.source.open();
    shown.source.send(4, stoppedMessage(4, SECOND_TURN));
    expect(shown.takenBack).toEqual(["Then dry it"]);
  });

  it("gives back on reopening what came once the conversation was left, and nothing twice", async () => {
    const cancels = new PendingCancels();
    const { fetcher } = answering(202);
    const left = new FakeConversationPage(fetcher, CONVERSATION_ID, cancels);
    const close = left.followWith(LONG_QUEUE);
    await left.conversation.stop(FIRST_TURN);
    left.source.send(5, stoppedMessage(5, THIRD_TURN));
    close();
    const events: EventContent[] = [
      ...LONG_QUEUE,
      { kind: "turn_cancelled", turnId: THIRD_TURN, stopOf: FIRST_TURN },
      { kind: "turn_cancelled", turnId: SECOND_TURN, stopOf: FIRST_TURN },
    ];
    const reopened = new FakeConversationPage(fetcher, CONVERSATION_ID, cancels);
    reopened.followWith(events)();
    const again = new FakeConversationPage(fetcher, CONVERSATION_ID, cancels);
    again.followWith(events);
    expect(left.takenBack).toEqual(["Then hang it"]);
    expect(reopened.takenBack).toEqual(["Then dry it"]);
    expect(again.takenBack).toEqual([]);
  });

  it.each([
    [503, ["Then dry it"]],
    [401, []],
  ])(
    "after a %i, gives back %j when a stop cancels the message all the same",
    async (status, texts) => {
      const shown = new FakeConversationPage(answering(status).fetcher);
      shown.followWith(QUEUE);
      await shown.conversation.stop(FIRST_TURN);
      expect(shown.page.stopState).toEqual({ turnId: FIRST_TURN, status: "refused" });
      shown.source.send(4, stoppedMessage(4, SECOND_TURN));
      expect(shown.takenBack).toEqual(texts);
    },
  );

  it("gives nothing back once the user has signed out", async () => {
    const cancels = new PendingCancels();
    const shown = new FakeConversationPage(answering(202).fetcher, CONVERSATION_ID, cancels);
    shown.followWith(QUEUE);
    await shown.conversation.stop(FIRST_TURN);
    cancels.clear();
    shown.source.send(4, stoppedMessage(4, SECOND_TURN));
    expect(shown.takenBack).toEqual([]);
  });

  it.each([
    ["edited", "answer", ["Then dry it"]],
    ["edited", "event", ["Then dry it"]],
    ["removed", "answer", []],
    ["removed", "event", []],
  ] as const)(
    "overtakes the cancel of a message being %s, the %s first: gives back %j",
    async (change, first, texts) => {
      const core = new SlowCore();
      const shown = new FakeConversationPage(core.fetcher);
      shown.followWith(QUEUE);
      let cancelling: Promise<void>;
      if (change === "edited") {
        cancelling = shown.conversation.edit(SECOND_TURN);
      } else {
        cancelling = shown.conversation.cancel(SECOND_TURN);
      }
      const stopping = shown.conversation.stop(FIRST_TURN);
      await core.answer(STOP_PATH, undefined, "oldest", 202);
      await stopping;
      if (first === "event") {
        shown.source.send(4, stoppedMessage(4, SECOND_TURN));
      }
      const refusal = { code: "turn_not_waiting", message: "This message has started." };
      await core.answer(`/api/conversations/${CONVERSATION_ID}/cancel`, refusal, "oldest", 409);
      await cancelling;
      if (first === "answer") {
        shown.source.send(4, stoppedMessage(4, SECOND_TURN));
      }
      expect(shown.takenBack).toEqual(texts);
      expect(shown.page.cancelRefusal).toBeUndefined();
    },
  );

  it("still gives the texts back when a second stop is denied after an unclear one", async () => {
    const shown = new FakeConversationPage(
      answeringInTurn([{ status: 503 }, { status: 401 }]).fetcher,
    );
    shown.followWith(QUEUE);
    await shown.conversation.stop(FIRST_TURN);
    await shown.conversation.stop(FIRST_TURN);
    shown.source.send(4, stoppedMessage(4, SECOND_TURN));
    expect(shown.takenBack).toEqual(["Then dry it"]);
  });

  it("says which texts come from the stop, and which from an edit during it", async () => {
    const shown = new FakeConversationPage(
      answeringInTurn([{ status: 202 }, { status: 204 }]).fetcher,
    );
    shown.followWith(LONG_QUEUE);
    await shown.conversation.stop(FIRST_TURN);
    await shown.conversation.edit(THIRD_TURN);
    shown.source.send(5, eventOf(5, { kind: "turn_cancelled", turnId: THIRD_TURN }));
    shown.source.send(6, stoppedMessage(6, SECOND_TURN));
    expect(shown.takenBack).toEqual(["Then hang it", "Then dry it"]);
    expect(shown.areFromStop).toEqual([false, true]);
  });
});
