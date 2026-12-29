import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { UnknownConversationError } from "../../../src/conversations/conversations.service.ts";
import { type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

/** A cut of the database that is shorter than the time during which a write is tried again. */
const CUT_MS = 3000;

let tested: ServiceUnderTest;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  tested = serviceUnderTest();
});

afterEach(() => {
  tested.service.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Follows this conversation; gives what is called once its stream ends. */
function followEnd(conversationId: string): () => void {
  const onClose = vi.fn();
  tested.events.subscribe(conversationId, { onEvent: () => {}, onClose });
  return onClose;
}

/** Takes the database down during the next deletion, stored or not, which cannot tell which. */
function loseAnswerOfDeletion(isStored: boolean): void {
  const deleteStored = tested.store.delete.bind(tested.store);
  vi.spyOn(tested.store, "delete").mockImplementationOnce(async (id) => {
    if (isStored) {
      await deleteStored(id);
    }
    tested.store.failure = "before";
    throw new StoreUnavailableError("ECONNRESET", true);
  });
}

describe("ConversationsService.delete", () => {
  it("deletes a conversation where nothing runs, and says whose agent has its folder", async () => {
    const { id } = await tested.service.create("demo", "One");
    const other = await tested.service.create("demo", "Other");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(await tested.service.delete(id)).toBe("demo");
    expect(tested.store.storedIds()).toEqual([other.id]);
    expect(tested.gateway.abandoned).toEqual([]);
  });

  it("stops the turn that runs, ends the streams, and forgets the messages that wait", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const onEnd = followEnd(id);
    await tested.service.delete(id);
    expect(onEnd).toHaveBeenCalledOnce();
    const { turn, listener } = tested.gateway.turnAt(0);
    expect(tested.gateway.abandoned).toEqual([turn.turnId]);
    // What its agent says until it stops changes nothing.
    listener.onEvent({ kind: "text_delta", text: "late" });
    listener.onEvent({ kind: "completed" });
    listener.onLost();
    await vi.runAllTimersAsync();
    expect(tested.gateway.given).toHaveLength(1);
    expect(tested.store.storedIds()).toEqual([]);
  });

  it("refuses the reply on its way to the question of its turn", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { turn, listener } = tested.gateway.turnAt(0);
    const questionId = randomUUID();
    listener.onEvent({ kind: "question_asked", questionId, questions: [] });
    await settle();
    const reply = { kind: "message", text: "Yes" } as const;
    const answered = expect(
      tested.service.answer(id, { turnId: turn.turnId, questionId, reply }),
    ).rejects.toMatchObject({ reason: { code: "question_closed" } });
    await tested.service.delete(id);
    await answered;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends the wait of a message for its agent", async () => {
    tested.gateway.waiting = "The agent is offline.";
    const { id } = await tested.service.create("demo", "One");
    await settle();
    expect(vi.getTimerCount()).toBe(1);
    await tested.service.delete(id);
    expect(vi.getTimerCount()).toBe(0);
    tested.gateway.waiting = undefined;
    tested.gateway.change("demo");
    await settle();
    expect(tested.gateway.given).toEqual([]);
  });

  it("abandons a turn that was just starting", async () => {
    const { id } = await tested.service.create("demo", "One");
    // Not settled: the start of the turn is still among the writes.
    await tested.service.delete(id);
    await settle();
    const given = tested.gateway.given.map(({ turn }) => turn.turnId);
    expect(tested.gateway.abandoned).toEqual(given);
  });

  it("keeps everything, the running turn too, when the database certainly stored nothing", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const onEnd = followEnd(id);
    tested.store.failure = "before";
    await expect(tested.service.delete(id)).rejects.toThrow(StoreUnavailableError);
    tested.store.failure = "none";
    expect(onEnd).not.toHaveBeenCalled();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.store.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_completed" });
    expect(tested.gateway.abandoned).toEqual([]);
  });

  it.each([true, false])(
    "deletes again when the database cut without an answer (stored: %s)",
    async (isStored) => {
      const { id } = await tested.service.create("demo", "One");
      await settle();
      loseAnswerOfDeletion(isStored);
      const deleted = tested.service.delete(id);
      await vi.advanceTimersByTimeAsync(CUT_MS);
      expect(tested.gateway.abandoned).toEqual([]);
      tested.store.failure = "none";
      await vi.advanceTimersByTimeAsync(CUT_MS);
      expect(await deleted).toBe("demo");
      expect(tested.gateway.abandoned).toHaveLength(1);
      expect(await tested.store.pendingDeletions()).toHaveLength(1);
    },
  );

  it("refuses a conversation that does not exist, or that was just deleted", async () => {
    await expect(tested.service.delete(randomUUID())).rejects.toThrow(UnknownConversationError);
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const first = tested.service.delete(id);
    await expect(tested.service.delete(id)).rejects.toThrow(UnknownConversationError);
    await first;
    expect(tested.gateway.abandoned).toHaveLength(1);
  });

  it("refuses a message sent at the same time from another tab, as for an unknown conversation", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const deleted = tested.service.delete(id);
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(UnknownConversationError);
    await deleted;
    await vi.runAllTimersAsync();
    expect(tested.gateway.given).toHaveLength(1);
  });

  it("is waited for by the shutdown", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    void tested.service.delete(id);
    tested.service.close();
    await tested.service.finishCancels();
    expect(tested.store.storedIds()).toEqual([]);
  });
});
