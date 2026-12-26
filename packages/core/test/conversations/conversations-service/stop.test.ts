import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { UnknownConversationError } from "../../../src/conversations/conversations.service.ts";
import { type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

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

describe("ConversationsService.stop", () => {
  it("asks the agent to stop the running turn, and starts the waiting one once it did", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const { turn, listener } = tested.gateway.turnAt(0);
    await tested.service.stop(id, turn.turnId);
    expect(tested.gateway.stops).toEqual([{ agent: "demo", turnId: turn.turnId }]);
    listener.onEvent({ kind: "stopped" });
    await settle();
    expect(tested.gateway.given).toHaveLength(2);
    expect(tested.gateway.stops).toHaveLength(1);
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

  it("stops a turn marked running in the store but not given to the agent yet", async () => {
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
