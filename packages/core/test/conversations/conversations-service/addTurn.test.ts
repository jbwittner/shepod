import { randomUUID } from "node:crypto";

import { type AgentSettings, EVENT_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import {
  ConversationsService,
  TurnRefusedError,
  UnknownConversationError,
} from "../../../src/conversations/conversations.service.ts";
import {
  COMMIT,
  followed,
  type ReportingListener,
  type ServiceUnderTest,
  serviceUnderTest,
  SETTINGS,
  settle,
  turnAttachment,
} from "../../helpers.ts";

/** Most events of one turn that wait to be written. */
const MAX_WAITING_EVENTS = 1000;

/** How long an event is written again before its turn is given up. */
const WRITE_RETRY_PERIOD_MS = 30_000;

/** Why a turn past that bound failed. */
const TOO_MANY_EVENTS_MESSAGE = "The agent sent too many events, turn lost.";

/** Reports this many tools at once, so that none is written before the last one is reported. */
function sendTools(listener: ReportingListener, count: number): void {
  for (let index = 0; index < count; index += 1) {
    listener.onEvent({ kind: "tool_started", toolUseId: "tool", name: "Read", summary: "" });
  }
}

/** The kinds stored for this many reported tools. */
function toolsStored(count: number): string[] {
  return Array.from({ length: count }, () => "tool_started");
}

/** The kinds of the events stored for a conversation, in order. */
function kindsOf({ store }: ServiceUnderTest, id: string): string[] {
  return store.storedEvents(id).map((event) => event.kind);
}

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
  it("fails a waiting turn with the error of a configuration that became wrong, then goes on", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await tested.service.addTurn(id, "Three");
    await settle();
    tested.gateway.configuration = { kind: "refused", message: "`p/profile.yaml` is missing" };
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.given).toHaveLength(1);
    const failures = tested.store
      .storedEvents(id)
      .filter((event) => event.kind === "turn_failed")
      .map((event) => event.message);
    const failure = "The agent cannot be used: `p/profile.yaml` is missing";
    expect(failures).toEqual([failure, failure]);
    tested.gateway.configuration = { kind: "default" };
    await tested.service.addTurn(id, "Four");
    await settle();
    expect(tested.gateway.turnAt(1).turn.text).toBe("Four");
  });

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

  it("runs a message that waits with the model chosen for it, on the profile of that moment", async () => {
    const configuration = { commit: COMMIT, settings: SETTINGS, subagents: [], files: [] };
    tested.gateway.configuration = { kind: "ready", configuration };
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two", "claude-haiku-5-5");
    await tested.service.addTurn(id, "Three");
    await settle();
    const later: AgentSettings = { ...SETTINGS, effort: "low" };
    tested.gateway.configuration = {
      kind: "ready",
      configuration: { ...configuration, settings: later },
    };
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    tested.gateway.turnAt(1).listener.onEvent({ kind: "completed" });
    await settle();
    const turns = tested.gateway.given.map((given) => given.turn);
    expect(turns.map((turn) => turn.model)).toEqual([undefined, "claude-haiku-5-5", undefined]);
    expect(turns.map((turn) => turn.configuration?.settings)).toEqual([SETTINGS, later, later]);
    expect(await tested.service.find(id)).not.toHaveProperty("model");
  });

  it("refuses a model that the agent does not offer, and stores nothing", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.notOffered.add("gpt-5.5");
    await expect(tested.service.addTurn(id, "Two", "gpt-5.5")).rejects.toThrow(TurnRefusedError);
    expect(tested.store.storedEvents(id)).toHaveLength(2);
  });

  it("fails a waiting message whose model is no longer offered, then starts the next one", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two", "claude-haiku-5-5");
    await tested.service.addTurn(id, "Three");
    await settle();
    tested.gateway.notOffered.add("claude-haiku-5-5");
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();

    expect(tested.store.storedEvents(id).slice(-3)).toMatchObject([
      { kind: "turn_started" },
      { kind: "turn_failed", message: "demo does not offer claude-haiku-5-5" },
      { kind: "turn_started" },
    ]);
    expect(tested.gateway.given.map((given) => given.turn.text)).toEqual(["One", "Three"]);
  });

  it("fails a waiting message with files whose agent is now too old, then starts the next one", async () => {
    const attachment = turnAttachment();
    await tested.store.attachments.create(attachment, Buffer.from("content"));
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two", undefined, [attachment.id]);
    await tested.service.addTurn(id, "Three");
    await settle();
    tested.gateway.isTooOldForFiles = true;
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.store.storedEvents(id).slice(-2)).toMatchObject([
      { kind: "turn_failed", message: "demo is too old for files" },
      { kind: "turn_started" },
    ]);
    expect(tested.gateway.given.map((given) => given.turn.text)).toEqual(["One", "Three"]);
  });

  it("lets the running turn go on when the files of the next message are refused", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const adding = tested.service.addTurn(id, "Two", undefined, [randomUUID()]);
    await expect(adding).rejects.toMatchObject({ reason: "missing" });
    await settle();
    expect(tested.gateway.abandoned).toEqual([]);
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.store.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_completed" });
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

  it("answers at once while the database is down, even once the turn is given up, then takes messages again", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.store.failure = "before";
    tested.gateway.turnAt(0).listener.onEvent({ kind: "context_lost" });
    await settle();
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(StoreUnavailableError);
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_PERIOD_MS);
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

  it("keeps a turn whose events waiting to be written reach the bound", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    sendTools(listener, MAX_WAITING_EVENTS);
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.stops).toEqual([]);
    expect(kindsOf(tested, id)).toEqual([
      "user_message",
      "turn_started",
      ...toolsStored(MAX_WAITING_EVENTS),
      "turn_completed",
    ]);
  });

  it("fails a turn past the bound, after what waited, and starts the next message", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const { listener, turn } = tested.gateway.turnAt(0);
    sendTools(listener, MAX_WAITING_EVENTS + 1);
    sendTools(listener, 3);
    listener.onEvent({ kind: "text_delta", text: "late" });
    listener.onEvent({ kind: "completed" });
    listener.onLost();
    await settle();
    await vi.advanceTimersByTimeAsync(100);
    expect(kindsOf(tested, id)).toEqual([
      "user_message",
      "turn_started",
      "user_message",
      ...toolsStored(MAX_WAITING_EVENTS),
      "turn_failed",
      "turn_started",
    ]);
    expect(tested.store.storedEvents(id).at(-2)).toMatchObject({
      turnId: turn.turnId,
      message: TOO_MANY_EVENTS_MESSAGE,
    });
    expect(tested.gateway.stops).toEqual([{ agent: "demo", turnId: turn.turnId }]);
    expect(tested.gateway.turnAt(1).turn.text).toBe("Two");
  });

  it("stores nothing after the failure when the text before an event passes the bound", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    sendTools(listener, MAX_WAITING_EVENTS);
    listener.onEvent({ kind: "text_delta", text: "one too many" });
    sendTools(listener, 1);
    await settle();
    expect(kindsOf(tested, id)).toEqual([
      "user_message",
      "turn_started",
      ...toolsStored(MAX_WAITING_EVENTS),
      "turn_failed",
    ]);
    expect(tested.gateway.stops).toHaveLength(1);
  });

  it("bounds text too, since a full batch waits to be written like an event", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    const fullBatch = "a".repeat(EVENT_TEXT_MAX_LENGTH);
    for (let index = 0; index <= MAX_WAITING_EVENTS; index += 1) {
      listener.onEvent({ kind: "text_delta", text: fullBatch });
    }
    await settle();
    expect(kindsOf(tested, id)).toEqual([
      "user_message",
      "turn_started",
      ...Array.from({ length: MAX_WAITING_EVENTS }, () => "text"),
      "turn_failed",
    ]);
  });

  it("counts only what still waits: a long turn that is written as it goes goes on", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    sendTools(listener, MAX_WAITING_EVENTS);
    await settle();
    sendTools(listener, MAX_WAITING_EVENTS);
    await settle();
    expect(tested.gateway.stops).toEqual([]);
    expect(kindsOf(tested, id)).toHaveLength(2 + 2 * MAX_WAITING_EVENTS);
  });

  it("forgets a conversation once its turns are over, and never before", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    const lastEventNumber = vi.spyOn(tested.store, "lastEventNumber");
    await tested.service.addTurn(id, "Two");
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    await tested.service.addTurn(id, "Three");
    expect(lastEventNumber).not.toHaveBeenCalled();
    tested.gateway.turnAt(1).listener.onEvent({ kind: "completed" });
    await settle();
    tested.gateway.turnAt(2).listener.onEvent({ kind: "completed" });
    await settle();
    await tested.service.addTurn(id, "Four");
    await settle();
    expect(lastEventNumber).toHaveBeenCalledTimes(1);
    expect(tested.gateway.turnAt(3).turn.text).toBe("Four");
    const numbers = tested.store.storedEvents(id).map((event) => event.number);
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  });

  it("remembers nothing of a conversation whose message the agent refuses", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    const lastEventNumber = vi.spyOn(tested.store, "lastEventNumber");
    tested.gateway.refused = { code: "agent_offline", message: "demo is offline" };
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(TurnRefusedError);
    await expect(tested.service.addTurn(id, "Two")).rejects.toThrow(TurnRefusedError);
    expect(lastEventNumber).toHaveBeenCalledTimes(2);
  });

  it("keeps a failure that is not recorded yet, however long the database is away", async () => {
    const { id } = await tested.service.create("demo", "One");
    await settle();
    tested.store.failure = "before";
    tested.gateway.turnAt(0).listener.onLost();
    await vi.advanceTimersByTimeAsync(60_000);
    tested.store.failure = "none";
    const lastEventNumber = vi.spyOn(tested.store, "lastEventNumber");
    await tested.service.addTurn(id, "Two");
    await settle();
    expect(lastEventNumber).not.toHaveBeenCalled();
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "turn_failed", message: "The agent stopped, turn lost." },
      { kind: "user_message" },
      { kind: "turn_started" },
    ]);
  });
});
