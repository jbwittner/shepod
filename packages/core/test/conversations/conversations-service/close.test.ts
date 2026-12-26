import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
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

describe("ConversationsService.close", () => {
  it("leaves no timer behind, whatever happens afterwards", async () => {
    const writing = await tested.service.create("demo", "One");
    await tested.service.create("demo", "Two");
    await settle();
    const first = tested.gateway.turnAt(0).listener;
    const second = tested.gateway.turnAt(1).listener;
    first.onEvent({ kind: "text_delta", text: "Half" });
    tested.store.failure = "before";
    second.onEvent({ kind: "context_lost" });
    await settle();
    expect(vi.getTimerCount()).toBe(2);
    tested.service.close();
    expect(vi.getTimerCount()).toBe(0);
    first.onEvent({ kind: "text_delta", text: " more" });
    first.onLost();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
    expect(tested.store.storedEvents(writing.id)).toHaveLength(2);
  });

  it("ends at once a write that is tried again, and those that wait behind it", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const append = vi.spyOn(tested.store, "append");
    append.mockRejectedValue(new StoreUnavailableError("unknown", false));
    tested.gateway.turnAt(0).listener.onEvent({ kind: "context_lost" });
    await settle();
    let isAnswered = false;
    void tested.service.addTurn(id, "Two").finally(() => {
      isAnswered = true;
    });
    await settle();
    expect(isAnswered).toBe(false);
    tested.service.close();
    await settle();
    expect(isAnswered).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("gives no turn that was still being started", async () => {
    const startNextTurn = tested.store.startNextTurn.bind(tested.store);
    let release = (): void => {};
    vi.spyOn(tested.store, "startNextTurn").mockImplementationOnce(async (id) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return startNextTurn(id);
    });
    await tested.service.create("demo", "One");
    await settle();
    tested.service.close();
    release();
    await settle();
    expect(tested.gateway.given).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops no turn when the write that was tried again is given up", async () => {
    await tested.service.create("demo", "One");
    await settle();
    tested.store.failure = "before";
    tested.gateway.turnAt(0).listener.onEvent({ kind: "context_lost" });
    await settle();
    tested.service.close();
    await settle();
    expect(tested.gateway.stops).toEqual([]);
    expect(tested.gateway.abandoned).toEqual([]);
  });

  it("starts nothing for the next core: a message that waits stays queued", async () => {
    tested.gateway.waiting = "not yet";
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.service.close();
    expect(vi.getTimerCount()).toBe(0);
    tested.gateway.waiting = undefined;
    tested.gateway.change("demo");
    await settle();
    expect(tested.gateway.given).toEqual([]);
    expect(tested.store.storedEvents(id)).toHaveLength(1);
  });

  it("stores nothing after an event that was given up, even once the database is back", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    tested.store.failure = "before";
    listener.onEvent({ kind: "context_lost" });
    listener.onEvent({ kind: "completed" });
    await settle();
    tested.store.failure = "none";
    tested.service.close();
    await settle();
    // Storing the second one would settle the first: the agent would never send it again.
    expect(tested.store.storedEvents(id).map(({ kind }) => kind)).toEqual([
      "user_message",
      "turn_started",
    ]);
    expect(tested.gateway.acknowledged).toEqual([]);
  });

  it("keeps a stop asked afterwards for the next core, and refuses an answer as offline", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { turnId } = tested.gateway.turnAt(0).turn;
    tested.service.close();
    await tested.service.stop(id, turnId);
    expect(serviceUnderTest(tested.store).gateway.followed[0]?.turn.isStopRequested).toBe(true);
    const reply = { kind: "message" as const, text: "Hi" };
    const answer = { turnId, questionId: "11111111-1111-4111-8111-111111111111", reply };
    await expect(tested.service.answer(id, answer)).rejects.toMatchObject({
      reason: { code: "agent_offline" },
    });
  });
});
