import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import {
  TurnRefusedError,
  UnknownConversationError,
} from "../../../src/conversations/conversations.service.ts";
import { followed, type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

/** Delay before the core tries again to record a failure. */
const FAILURE_RETRY_DELAY_MS = 5000;

/** How long a write that was certainly not stored is tried again. */
const WRITE_RETRY_PERIOD_MS = 30_000;

/** A cut of the database that is shorter than this period. */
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

/** The id of the turn of the message with this text. */
function turnIdOf(conversationId: string, text: string): string {
  const messages = tested.store.storedEvents(conversationId);
  const message = messages.find((event) => event.kind === "user_message" && event.text === text);
  return message?.turnId ?? "";
}

/** The kinds of the events stored for this conversation, in order. */
function kindsOf(conversationId: string): string[] {
  return tested.store.storedEvents(conversationId).map((event) => event.kind);
}

/** The texts of the turns that the agent received, in order. */
function givenTexts(): string[] {
  return tested.gateway.given.map(({ turn }) => turn.text);
}

/** Creates a conversation whose agent runs "One", while "Two" and "Three" wait; gives its id. */
async function startWithTwoWaiting(): Promise<string> {
  const { id } = await tested.service.create("demo", "One");
  await tested.service.addTurn(id, "Two");
  await tested.service.addTurn(id, "Three");
  await settle();
  return id;
}

/** Keeps the next turn from its agent once the store marked it running; gives what lets it go on. */
function holdNextStart(): () => void {
  const startNextTurn = tested.store.startNextTurn.bind(tested.store);
  const released = Promise.withResolvers<undefined>();
  vi.spyOn(tested.store, "startNextTurn").mockImplementationOnce(async (...call) => {
    const started = await startNextTurn(...call);
    await released.promise;
    return started;
  });
  return () => {
    released.resolve(undefined);
  };
}

/** Takes the database down during the cancel of a stop, stored or not, which cannot tell which. */
function loseAnswerOfCancels(isStored: boolean): void {
  const cancelWaiting = tested.store.cancelWaiting.bind(tested.store);
  vi.spyOn(tested.store, "cancelWaiting").mockImplementationOnce(async (...call) => {
    if (isStored) {
      await cancelWaiting(...call);
    }
    tested.store.failure = "before";
    throw new StoreUnavailableError("ECONNRESET", true);
  });
}

describe("ConversationsService.stop", () => {
  it("asks the agent to stop the running turn, and cancels those that wait, the newest first", async () => {
    const id = await startWithTwoWaiting();
    const received = followed(tested.events, id);
    const { turn, listener } = tested.gateway.turnAt(0);
    await tested.service.stop(id, turn.turnId);
    expect(tested.gateway.stops).toEqual([{ agent: "demo", turnId: turn.turnId }]);
    listener.onEvent({ kind: "stopped" });
    await settle();
    expect(tested.gateway.given).toHaveLength(1);
    expect(tested.gateway.stops).toHaveLength(1);
    expect(received).toMatchObject([
      { kind: "turn_cancelled", turnId: turnIdOf(id, "Three"), stopOf: turn.turnId },
      { kind: "turn_cancelled", turnId: turnIdOf(id, "Two"), stopOf: turn.turnId },
      { kind: "turn_stopped", turnId: turn.turnId },
    ]);
    expect(received).toEqual(tested.store.storedEvents(id).slice(-received.length));
  });

  it("cancels those that wait even when the agent ends its turn before it hears of the stop", async () => {
    const id = await startWithTwoWaiting();
    const { turn, listener } = tested.gateway.turnAt(0);
    const stopping = tested.service.stop(id, turn.turnId);
    listener.onEvent({ kind: "completed" });
    await stopping;
    await settle();
    expect(givenTexts()).toEqual(["One"]);
    expect(kindsOf(id).slice(-3)).toEqual(["turn_cancelled", "turn_cancelled", "turn_completed"]);
  });

  it("starts a message sent after the stop, once the turn has stopped", async () => {
    const id = await startWithTwoWaiting();
    const { turn, listener } = tested.gateway.turnAt(0);
    await tested.service.stop(id, turn.turnId);
    await tested.service.addTurn(id, "Four");
    listener.onEvent({ kind: "stopped" });
    await settle();
    expect(givenTexts()).toEqual(["One", "Four"]);
  });

  it("cancels, once, what waits for an agent that is away, which can be lost afterwards", async () => {
    const id = await startWithTwoWaiting();
    tested.gateway.isTakingStops = false;
    const { turn, listener } = tested.gateway.turnAt(0);
    await tested.service.stop(id, turn.turnId);
    listener.onLost();
    await settle();
    expect(kindsOf(id).slice(-3)).toEqual(["turn_cancelled", "turn_cancelled", "turn_failed"]);
  });

  it("gives a message to its cancel or to the stop, never to both", async () => {
    const id = await startWithTwoWaiting();
    const cancelling = tested.service.cancel(id, turnIdOf(id, "Two"));
    const stopping = tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    const refused = expect(tested.service.cancel(id, turnIdOf(id, "Three"))).rejects.toThrow(
      TurnRefusedError,
    );
    await Promise.all([cancelling, stopping, refused]);
    const cancelled = tested.store.storedEvents(id).slice(-2);
    expect(cancelled.map(({ turnId }) => turnId)).toEqual([
      turnIdOf(id, "Two"),
      turnIdOf(id, "Three"),
    ]);
    expect(cancelled[0]).not.toHaveProperty("stopOf");
    expect(cancelled[1]).toHaveProperty("stopOf");
  });

  it("does nothing when no turn runs", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    expect(tested.gateway.stops).toEqual([]);
  });

  it("does not reach the next turn when it arrives after the final event", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    // The final event is received but not stored yet: the next turn starts while stop() runs.
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    await settle();
    expect(tested.gateway.given).toHaveLength(2);
    expect(tested.gateway.stops).toEqual([]);
  });

  it("keeps the stop, for an agent that is away and for the next start of the core", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.isTakingStops = false;
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    expect(serviceUnderTest(tested.store).gateway.followed[0]?.turn).toMatchObject({
      isStopRequested: true,
    });
  });

  it("fails when the stop can be neither sent nor kept", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.isTakingStops = false;
    tested.store.failure = "before";
    await expect(tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId)).rejects.toThrow(
      StoreUnavailableError,
    );
  });

  it("still cancels what waits once the database is back, although the stop itself was refused", async () => {
    const id = await startWithTwoWaiting();
    tested.gateway.isTakingStops = false;
    tested.store.failure = "before";
    await expect(tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId)).rejects.toThrow(
      StoreUnavailableError,
    );
    await vi.advanceTimersByTimeAsync(CUT_MS);
    expect(kindsOf(id)).not.toContain("turn_cancelled");
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(CUT_MS);
    expect(kindsOf(id).slice(-2)).toEqual(["turn_cancelled", "turn_cancelled"]);
    expect(tested.gateway.abandoned).toEqual([]);
  });

  it("refuses an unknown conversation", async () => {
    await expect(tested.service.stop(randomUUID(), randomUUID())).rejects.toThrow(
      UnknownConversationError,
    );
  });

  it("stops the turn even while the database is down", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.store.failure = "before";
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    expect(tested.gateway.stops).toHaveLength(1);
  });

  it("answers while the database is down, and cancels once it is back what waited at the stop", async () => {
    const id = await startWithTwoWaiting();
    const received = followed(tested.events, id);
    const { turn, listener } = tested.gateway.turnAt(0);
    const conversation = await tested.store.find(id);
    tested.store.failure = "before";
    await tested.service.stop(id, turn.turnId);
    // Read just before the cut: only the write of this message waits behind the cancel.
    vi.spyOn(tested.store, "find").mockResolvedValueOnce(conversation);
    const adding = tested.service.addTurn(id, "Four");
    await settle();
    listener.onEvent({ kind: "stopped" });
    await vi.advanceTimersByTimeAsync(CUT_MS);
    expect(received).toEqual([]);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(CUT_MS);
    await adding;
    expect(kindsOf(id).slice(-5)).toEqual([
      "turn_cancelled",
      "turn_cancelled",
      "user_message",
      "turn_stopped",
      "turn_started",
    ]);
    expect(received).toEqual(tested.store.storedEvents(id).slice(-received.length));
    expect(givenTexts()).toEqual(["One", "Four"]);
  });

  it.each([true, false])(
    "publishes once what it cancelled when the answer was lost, stored or not (%s)",
    async (isStored) => {
      const id = await startWithTwoWaiting();
      const received = followed(tested.events, id);
      loseAnswerOfCancels(isStored);
      const { turn, listener } = tested.gateway.turnAt(0);
      await tested.service.stop(id, turn.turnId);
      listener.onEvent({ kind: "stopped" });
      await vi.advanceTimersByTimeAsync(CUT_MS);
      tested.store.failure = "none";
      await vi.advanceTimersByTimeAsync(CUT_MS);
      expect(received.map(({ kind }) => kind)).toEqual([
        "turn_cancelled",
        "turn_cancelled",
        "turn_stopped",
      ]);
      expect(received).toEqual(tested.store.storedEvents(id).slice(-received.length));
      expect(tested.gateway.abandoned).toEqual([]);
      expect(givenTexts()).toEqual(["One"]);
    },
  );

  it.each([true, false])(
    "starts nothing when the database stays down, whether the answer was lost or not (%s)",
    async (isAnswerLost) => {
      const id = await startWithTwoWaiting();
      const received = followed(tested.events, id);
      if (isAnswerLost) {
        loseAnswerOfCancels(false);
      } else {
        tested.store.failure = "before";
      }
      const { turn } = tested.gateway.turnAt(0);
      await tested.service.stop(id, turn.turnId);
      await vi.advanceTimersByTimeAsync(WRITE_RETRY_PERIOD_MS + CUT_MS);
      expect(tested.gateway.abandoned).toEqual([turn.turnId]);
      tested.store.failure = "none";
      await vi.advanceTimersByTimeAsync(FAILURE_RETRY_DELAY_MS);
      expect(received.map(({ kind }) => kind)).toEqual([
        "turn_failed",
        "turn_failed",
        "turn_failed",
      ]);
      expect(givenTexts()).toEqual(["One"]);
    },
  );

  it("ends its tries when the service closes, and leaves the messages to the next core", async () => {
    const id = await startWithTwoWaiting();
    tested.store.failure = "before";
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    await settle();
    tested.service.close();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    expect(tested.gateway.abandoned).toEqual([]);
    tested.store.failure = "none";
    const next = serviceUnderTest(tested.store);
    next.gateway.followed[0]?.listener.onEvent({ kind: "completed" });
    await settle();
    expect(next.gateway.turnAt(0).turn.text).toBe("Two");
  });

  it("cancels what waits for the next core too, once the service is closed", async () => {
    const id = await startWithTwoWaiting();
    tested.service.close();
    await tested.service.stop(id, tested.gateway.turnAt(0).turn.turnId);
    await settle();
    expect(kindsOf(id).slice(-2)).toEqual(["turn_cancelled", "turn_cancelled"]);
    const next = serviceUnderTest(tested.store);
    next.gateway.followed[0]?.listener.onEvent({ kind: "stopped" });
    await settle();
    expect(next.gateway.given).toEqual([]);
  });

  it("reaches the agent while an event is being written again", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener, turn } = tested.gateway.turnAt(0);
    tested.store.failure = "before";
    listener.onEvent({ kind: "context_lost" });
    await vi.advanceTimersByTimeAsync(3_000);
    await tested.service.stop(id, turn.turnId);
    expect(tested.gateway.stops).toHaveLength(1);
    listener.onEvent({ kind: "stopped" });
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "context_lost" },
      { kind: "turn_stopped" },
    ]);
  });

  it("leaves the next turn alone when it names the one that completed", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const first = tested.gateway.turnAt(0);
    first.listener.onEvent({ kind: "completed" });
    await settle();
    await tested.service.stop(id, first.turn.turnId);
    await settle();
    expect(tested.gateway.stops).toEqual([]);
    expect(await tested.service.find(id)).toMatchObject({ state: "running" });
  });

  it("does nothing for a turn that waits", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const waiting = tested.store.storedEvents(id).at(-1)?.turnId ?? "";
    await tested.service.stop(id, waiting);
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.turnAt(1).turn.turnId).toBe(waiting);
    expect(tested.gateway.stops).toEqual([]);
  });

  it("cancels what waits behind a turn that is starting, but not a message sent since the stop", async () => {
    const release = holdNextStart();
    const { id } = await tested.service.create("demo", "One");
    const before = tested.service.addTurn(id, "Two");
    await settle();
    await tested.service.stop(id, turnIdOf(id, "One"));
    const after = tested.service.addTurn(id, "Three");
    await settle();
    release();
    await Promise.all([before, after]);
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "stopped" });
    await settle();
    expect(givenTexts()).toEqual(["One", "Three"]);
    expect(kindsOf(id).filter((kind) => kind === "turn_cancelled")).toHaveLength(1);
  });

  it("cancels nothing when the turn that is starting is not the one to stop", async () => {
    const id = await startWithTwoWaiting();
    const first = tested.gateway.turnAt(0);
    const release = holdNextStart();
    first.listener.onEvent({ kind: "completed" });
    await settle();
    await tested.service.stop(id, first.turn.turnId);
    release();
    await settle();
    tested.gateway.turnAt(1).listener.onEvent({ kind: "completed" });
    await settle();
    expect(givenTexts()).toEqual(["One", "Two", "Three"]);
    expect(tested.gateway.stops).toEqual([]);
  });

  it("cancels what waits behind a turn that its agent never received, and which starts again", async () => {
    const id = await startWithTwoWaiting();
    const { turn, listener } = tested.gateway.turnAt(0);
    listener.onNotReceived();
    await tested.service.stop(id, turn.turnId);
    await settle();
    expect(tested.gateway.stops).toEqual([{ agent: "demo", turnId: turn.turnId }]);
    tested.gateway.turnAt(1).listener.onEvent({ kind: "stopped" });
    await settle();
    expect(givenTexts()).toEqual(["One", "One"]);
  });

  it("stops a turn marked running in the store but not given to the agent yet", async () => {
    const release = holdNextStart();
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const turnId = tested.store.storedEvents(id)[0]?.turnId ?? "";
    await tested.service.stop(id, turnId);
    expect(tested.gateway.given).toEqual([]);
    release();
    await settle();
    expect(tested.gateway.given).toHaveLength(1);
    expect(tested.gateway.stops).toEqual([{ agent: "demo", turnId }]);
    expect(serviceUnderTest(tested.store).gateway.followed[0]?.turn).toMatchObject({
      isStopRequested: true,
    });
    tested.gateway.turnAt(0).listener.onEvent({ kind: "stopped" });
    await settle();
    expect(tested.gateway.stops).toHaveLength(1);
  });
});
