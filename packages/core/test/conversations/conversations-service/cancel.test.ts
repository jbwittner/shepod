import { randomUUID } from "node:crypto";

import type { ConversationEvent } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { UnknownConversationError } from "../../../src/conversations/conversations.service.ts";
import { followed, type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

/** Longest wait of a message for its agent. */
const WAIT_TIMEOUT_MS = 15 * 60_000;

/** Delay before the core tries again to record a failure. */
const FAILURE_RETRY_DELAY_MS = 5000;

/** How long a write that was certainly not stored is tried again. */
const WRITE_RETRY_PERIOD_MS = 30_000;

/** A cut of the database that is shorter than this period. */
const CUT_MS = 3000;

/** What a refused cancel rejects with. */
const NOT_WAITING = {
  name: "TurnRefusedError",
  reason: {
    code: "turn_not_waiting",
    message: "This message has started: stop the turn instead.",
  },
};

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

/** The id of the turn of the message with this text. */
function turnIdOf(conversationId: string, text: string): string {
  const messages = tested.store.storedEvents(conversationId);
  const message = messages.find((event) => event.kind === "user_message" && event.text === text);
  return message?.turnId ?? "";
}

/** The kinds of these events, in order. */
function kindsOf(events: ConversationEvent[]): string[] {
  return events.map((event) => event.kind);
}

/** The texts of the turns that the agent received, in order. */
function givenTexts(service: ServiceUnderTest): string[] {
  return service.gateway.given.map(({ turn }) => turn.text);
}

/** Creates a conversation whose agent runs "One", while "Two" and "Three" wait; gives its id. */
async function startWithTwoWaiting(): Promise<string> {
  const { id } = await tested.service.create("demo", "One");
  await tested.service.addTurn(id, "Two");
  await tested.service.addTurn(id, "Three");
  await settle();
  return id;
}

/** Takes the database down during the next cancel, stored or not, which cannot tell which. */
function loseAnswerOfCancel(isStored: boolean): void {
  const cancelQueued = tested.store.cancelQueued.bind(tested.store);
  vi.spyOn(tested.store, "cancelQueued").mockImplementationOnce(async (...call) => {
    if (isStored) {
      await cancelQueued(...call);
    }
    tested.store.failure = "before";
    throw new StoreUnavailableError("ECONNRESET", true);
  });
}

/** Ends the running turn, and expects that it was never stopped and that the agent got these texts. */
async function expectOthersGoOn(texts: string[]): Promise<void> {
  expect(tested.gateway.stops).toEqual([]);
  tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
  await settle();
  expect(givenTexts(tested)).toEqual(texts);
}

describe("ConversationsService.cancel", () => {
  it("keeps from the agent a message that waits, publishes it once, and starts the next one", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await tested.service.addTurn(id, "Three");
    await settle();
    const received = followed(tested.events, id);
    const turnId = turnIdOf(id, "Two");
    await tested.service.cancel(id, turnId);
    await settle();
    expect(received).toMatchObject([{ kind: "turn_cancelled", turnId }]);
    expect(tested.gateway.stops).toEqual([]);
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(givenTexts(tested)).toEqual(["One", "Three"]);
    expect(received).toEqual(tested.store.storedEvents(id).slice(-received.length));
    expect(kindsOf(received)).toEqual(["turn_cancelled", "turn_completed", "turn_started"]);
  });

  it("refuses a message that is starting, whose turn goes on", async () => {
    const startNextTurn = tested.store.startNextTurn.bind(tested.store);
    let release = (): void => {};
    vi.spyOn(tested.store, "startNextTurn").mockImplementationOnce(async (conversationId) => {
      const started = await startNextTurn(conversationId);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return started;
    });
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const refused = expect(tested.service.cancel(id, turnIdOf(id, "One"))).rejects.toMatchObject(
      NOT_WAITING,
    );
    release();
    await refused;
    await settle();
    expect(tested.gateway.stops).toEqual([]);
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(kindsOf(tested.store.storedEvents(id))).toEqual([
      "user_message",
      "turn_started",
      "turn_completed",
    ]);
  });

  it("refuses a second cancel of the same message", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    const turnId = turnIdOf(id, "Two");
    const first = tested.service.cancel(id, turnId);
    await expect(tested.service.cancel(id, turnId)).rejects.toMatchObject(NOT_WAITING);
    await first;
    const cancelled = tested.store.storedEvents(id).filter(({ kind }) => kind === "turn_cancelled");
    expect(cancelled).toHaveLength(1);
  });

  it("refuses an unknown conversation", async () => {
    await expect(tested.service.cancel(randomUUID(), randomUUID())).rejects.toThrow(
      UnknownConversationError,
    );
  });

  it("refuses a message of a conversation where nothing runs any more", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    await expect(tested.service.cancel(id, turnIdOf(id, "One"))).rejects.toMatchObject(NOT_WAITING);
  });

  it("ends the wait of the only message for its agent: the next one waits its own 15 minutes", async () => {
    tested.gateway.waiting = "The agent is offline.";
    const { id } = await tested.service.create("demo", "One");
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS - 1);
    await tested.service.cancel(id, turnIdOf(id, "One"));
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    await tested.service.addTurn(id, "Two");
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS - 1);
    expect(kindsOf(tested.store.storedEvents(id))).toEqual([
      "user_message",
      "turn_cancelled",
      "user_message",
    ]);
  });

  it("leaves the other message waiting for its agent, which gets it once back", async () => {
    tested.gateway.waiting = "The agent is offline.";
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    await tested.service.cancel(id, turnIdOf(id, "One"));
    await settle();
    tested.gateway.waiting = undefined;
    tested.gateway.change("demo");
    await settle();
    expect(givenTexts(tested)).toEqual(["Two"]);
  });

  it("does not extend the wait of the other message: it fails 15 minutes after its beginning", async () => {
    tested.gateway.waiting = "The agent is offline.";
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS - 1);
    await tested.service.cancel(id, turnIdOf(id, "One"));
    await settle();
    expect(kindsOf(tested.store.storedEvents(id)).at(-1)).toBe("turn_cancelled");
    await vi.advanceTimersByTimeAsync(1);
    expect(tested.store.storedEvents(id).at(-1)).toMatchObject({
      kind: "turn_failed",
      turnId: turnIdOf(id, "Two"),
    });
  });

  it("fails at once while the database is down, and the message still starts later", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    tested.store.failure = "before";
    await expect(tested.service.cancel(id, turnIdOf(id, "Two"))).rejects.toThrow(
      StoreUnavailableError,
    );
    tested.store.failure = "none";
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(givenTexts(tested)).toEqual(["One", "Two"]);
  });

  it("confirms a cancel that was stored although its answer was lost, and publishes it once", async () => {
    const id = await startWithTwoWaiting();
    const received = followed(tested.events, id);
    loseAnswerOfCancel(true);
    let isConfirmed = false;
    const cancelled = tested.service.cancel(id, turnIdOf(id, "Two")).then(() => {
      isConfirmed = true;
    });
    await vi.advanceTimersByTimeAsync(CUT_MS);
    expect(isConfirmed).toBe(false);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(CUT_MS);
    await cancelled;
    expect(kindsOf(received)).toEqual(["turn_cancelled"]);
    await expectOthersGoOn(["One", "Three"]);
    expect(received).toEqual(tested.store.storedEvents(id).slice(-received.length));
  });

  it("cancels again when the database cut before it stored the cancel", async () => {
    const id = await startWithTwoWaiting();
    const received = followed(tested.events, id);
    loseAnswerOfCancel(false);
    const cancelled = tested.service.cancel(id, turnIdOf(id, "Two"));
    await vi.advanceTimersByTimeAsync(CUT_MS);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(CUT_MS);
    await cancelled;
    expect(kindsOf(received)).toEqual(["turn_cancelled"]);
    await expectOthersGoOn(["One", "Three"]);
  });

  it("refuses a message that has started, whose turn goes on, although the database cut", async () => {
    const id = await startWithTwoWaiting();
    const received = followed(tested.events, id);
    loseAnswerOfCancel(true);
    const refused = expect(tested.service.cancel(id, turnIdOf(id, "One"))).rejects.toMatchObject(
      NOT_WAITING,
    );
    await vi.advanceTimersByTimeAsync(CUT_MS);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(CUT_MS);
    await refused;
    expect(received).toEqual([]);
    await expectOthersGoOn(["One", "Two"]);
  });

  it("fails every turn when the database stays down, as nobody knows if the cancel is stored", async () => {
    const id = await startWithTwoWaiting();
    const received = followed(tested.events, id);
    loseAnswerOfCancel(true);
    const refused = expect(tested.service.cancel(id, turnIdOf(id, "Two"))).rejects.toThrow(
      StoreUnavailableError,
    );
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_PERIOD_MS + CUT_MS);
    await refused;
    expect(tested.gateway.abandoned).toEqual([turnIdOf(id, "One")]);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(FAILURE_RETRY_DELAY_MS);
    expect(kindsOf(received)).toEqual(["turn_cancelled", "turn_failed", "turn_failed"]);
    expect(givenTexts(tested)).toEqual(["One"]);
  });

  it("answers at once when the service closes while the cancel is tried again", async () => {
    const id = await startWithTwoWaiting();
    loseAnswerOfCancel(false);
    const refused = expect(tested.service.cancel(id, turnIdOf(id, "Two"))).rejects.toThrow(
      StoreUnavailableError,
    );
    await settle();
    tested.service.close();
    await refused;
    expect(vi.getTimerCount()).toBe(0);
    expect(tested.gateway.abandoned).toEqual([]);
  });

  it("publishes first what a failure of the database kept from being published", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const received = followed(tested.events, id);
    const addTurn = tested.store.addTurn.bind(tested.store);
    vi.spyOn(tested.store, "addTurn").mockImplementationOnce(async (...call) => {
      await addTurn(...call);
      tested.store.failure = "before";
      throw new StoreUnavailableError("ECONNRESET", true);
    });
    await expect(tested.service.addTurn(id, "Three")).rejects.toThrow(StoreUnavailableError);
    await settle();
    tested.store.failure = "none";
    // The failure to record takes every message: this one no longer waits.
    await expect(tested.service.cancel(id, turnIdOf(id, "Two"))).rejects.toMatchObject(NOT_WAITING);
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS);
    expect(received).toEqual(tested.store.storedEvents(id).slice(-received.length));
    expect(kindsOf(received)).toEqual([
      "user_message",
      "turn_failed",
      "turn_failed",
      "turn_failed",
    ]);
  });

  it("cancels each message for the next core too, once the service is closed", async () => {
    tested.gateway.waiting = "The agent is offline.";
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    tested.service.close();
    await tested.service.cancel(id, turnIdOf(id, "One"));
    await settle();
    await tested.service.cancel(id, turnIdOf(id, "Two"));
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    const next = serviceUnderTest(tested.store);
    await settle();
    expect(next.gateway.given).toEqual([]);
    expect(kindsOf(tested.store.storedEvents(id)).slice(2)).toEqual([
      "turn_cancelled",
      "turn_cancelled",
    ]);
  });

  it("leaves the message to the next core when the database closed too", async () => {
    tested.gateway.waiting = "The agent is offline.";
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.service.close();
    tested.store.failure = "before";
    await expect(tested.service.cancel(id, turnIdOf(id, "One"))).rejects.toThrow(
      StoreUnavailableError,
    );
    tested.store.failure = "none";
    const next = serviceUnderTest(tested.store);
    await settle();
    expect(givenTexts(next)).toEqual(["One"]);
  });
});
