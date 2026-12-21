import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import {
  ConversationsService,
  TurnRefusedError,
  UnknownConversationError,
} from "../../../src/conversations/conversations.service.ts";
import { followed, type ServiceUnderTest, serviceUnderTest, settle } from "../../helpers.ts";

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

describe("ConversationsService.addTurn", () => {
  it("makes a second message wait, and starts it when the first turn ends", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    expect(tested.gateway.given.map((given) => given.turn.text)).toEqual(["One"]);
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.given.map((given) => given.turn.text)).toEqual(["One", "Two"]);
    expect(tested.gateway.turnAt(1).turn.hasHistory).toBe(true);
    expect(tested.store.storedEvents(id).map((event) => event.kind)).toEqual([
      "user_message",
      "turn_started",
      "user_message",
      "turn_completed",
      "turn_started",
    ]);
  });

  it("refuses an unknown conversation", async () => {
    await expect(tested.service.addTurn(randomUUID(), "Hello")).rejects.toThrow(
      UnknownConversationError,
    );
  });

  it("stores nothing when the agent cannot take a turn", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.refused = { code: "agent_not_ready", message: "demo is not ready" };
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(TurnRefusedError);
    expect(tested.store.storedEvents(id)).toHaveLength(2);
  });

  it("does not let a connection lost late fail the next turn", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const first = tested.gateway.turnAt(0).listener;
    first.onEvent({ kind: "completed" });
    await settle();
    first.onLost();
    first.onEvent({ kind: "failed", message: "late" });
    await settle();
    expect(await tested.service.find(id)).toMatchObject({ state: "running" });
    expect(tested.store.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_started" });
  });

  it("starts a message sent after a lost connection", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.turnAt(0).listener.onLost();
    await tested.service.addTurn(id, "Two");
    await settle();
    expect(tested.gateway.given.map((given) => given.turn.text)).toEqual(["One", "Two"]);
    expect(await tested.service.find(id)).toMatchObject({ state: "running" });
  });

  it("answers at once while the database is down, then takes messages again", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.store.failure = "before";
    tested.gateway.turnAt(0).listener.onEvent({ kind: "context_lost" });
    await settle();
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(StoreUnavailableError);
    tested.store.failure = "none";
    // Before the 5 s: the failure of the first turn is recorded first, and spares this message.
    await tested.service.addTurn(id, "Three");
    await settle();
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "turn_failed" },
      { kind: "user_message", text: "Three" },
      { kind: "turn_started" },
    ]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await tested.service.find(id)).toMatchObject({ state: "running" });
  });

  it("fails and publishes a message that was stored although the database reported a failure", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    // Another service, as after a restart of the core: it has not written in this conversation yet.
    const restarted = new ConversationsService(tested.store, tested.gateway, tested.events);
    const received = followed(tested.events, id);
    vi.spyOn(tested.store, "addTurn").mockImplementationOnce(async (...call) => {
      tested.store.failure = "after_commit";
      return tested.store.addTurn(...call);
    });
    await expect(restarted.addTurn(id, "Two")).rejects.toThrow(StoreUnavailableError);
    await settle();
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(5_000);
    restarted.close();
    expect(tested.gateway.given).toHaveLength(1);
    expect(received).toMatchObject([
      { number: 4, kind: "user_message", text: "Two" },
      { number: 5, kind: "turn_failed" },
    ]);
  });

  it("stops and fails the running turn too when a message may have been stored", async () => {
    const { id } = await tested.service.create("demo", "One");
    const received = followed(tested.events, id);
    await settle();
    vi.spyOn(tested.store, "addTurn").mockRejectedValueOnce(
      new StoreUnavailableError("57P01", true),
    );
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(StoreUnavailableError);
    await settle();
    expect(tested.gateway.stops).toHaveLength(1);
    expect(received.map((event) => event.kind)).toEqual(["turn_started", "turn_failed"]);
    await tested.service.addTurn(id, "Three");
    await settle();
    expect(tested.gateway.turnAt(1).turn.text).toBe("Three");
  });

  it("leaves the running turn alone when a message was certainly not stored", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const busy = new StoreUnavailableError("unknown", false);
    vi.spyOn(tested.store, "addTurn").mockRejectedValueOnce(busy);
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(StoreUnavailableError);
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tested.gateway.stops).toEqual([]);
    expect(tested.store.storedEvents(id).map((event) => event.kind)).toEqual([
      "user_message",
      "turn_started",
      "turn_completed",
    ]);
  });
});
