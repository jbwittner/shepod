import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { TurnRefusedError } from "../../../src/conversations/conversations.service.ts";
import {
  COMMIT,
  followed,
  type ServiceUnderTest,
  serviceUnderTest,
  SETTINGS,
  settle,
  turnAttachment,
  withoutDigest,
} from "../../helpers.ts";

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

/** How long a message waits for its agent. */
const WAIT_TIMEOUT_MS = 15 * 60_000;

describe("ConversationsService.create", () => {
  it("stores the first message, then gives the turn to the agent", async () => {
    const conversation = await tested.service.create("demo", "Hello\nyou");
    await settle();
    expect(conversation).toMatchObject({ agent: "demo", title: "Hello", state: "idle" });
    const events = tested.store.storedEvents(conversation.id);
    expect(events.map((event) => event.kind)).toEqual(["user_message", "turn_started"]);
    expect(tested.gateway.given).toMatchObject([
      {
        agent: "demo",
        turn: {
          type: "turn_start",
          conversationId: conversation.id,
          turnId: events[0]?.turnId,
          text: "Hello\nyou",
          hasHistory: false,
        },
      },
    ]);
  });

  it("gives the turn the files of the message, and shows them without their digest", async () => {
    const attachment = turnAttachment();
    await tested.store.attachments.create(attachment, Buffer.from("content"));
    const ids = [attachment.id];
    const { id } = await tested.service.create("demo", "See it", undefined, ids);
    await settle();
    expect(tested.gateway.turnAt(0).turn.attachments).toEqual([attachment]);
    expect(tested.store.storedEvents(id)[0]).toMatchObject({
      attachments: [withoutDigest(attachment)],
    });
  });

  it("stores nothing when a file is missing, and goes on with the next message", async () => {
    const creating = tested.service.create("demo", "See it", undefined, [randomUUID()]);
    await expect(creating).rejects.toMatchObject({ reason: "missing" });
    await settle();
    expect(tested.store.storedIds()).toEqual([]);
  });

  it("refuses files for an agent too old for them, which takes a message without any", async () => {
    tested.gateway.isTooOldForFiles = true;
    const attachment = turnAttachment();
    await tested.store.attachments.create(attachment, Buffer.from("content"));
    const creating = tested.service.create("demo", "See it", undefined, [attachment.id]);
    await expect(creating).rejects.toMatchObject({ reason: { code: "agent_needs_update" } });
    expect(tested.store.storedIds()).toEqual([]);
    await tested.service.create("demo", "Hello");
    await settle();
    expect(tested.gateway.turnAt(0).turn).not.toHaveProperty("attachments");
  });

  it("gives the turn the configuration of that moment, and records its commit", async () => {
    const configuration = { commit: COMMIT, settings: SETTINGS, subagents: [], files: [] };
    tested.gateway.configuration = { kind: "ready", configuration };
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    expect(tested.gateway.turnAt(0).turn.configuration).toEqual(configuration);
    expect(tested.store.storedEvents(id)[1]).toMatchObject({
      kind: "turn_started",
      commit: COMMIT,
    });
  });

  it("gives the chosen model with the turn, and leaves the profile's settings unchanged", async () => {
    const configuration = { commit: COMMIT, settings: SETTINGS, subagents: [], files: [] };
    tested.gateway.configuration = { kind: "ready", configuration };
    const chosen = await tested.service.create("demo", "Hello", "claude-haiku-5-5");
    await tested.service.create("demo", "Hello");
    await settle();
    expect(chosen.model).toBe("claude-haiku-5-5");
    const [first, second] = tested.gateway.given.map((given) => given.turn);
    expect(first).toMatchObject({ model: "claude-haiku-5-5", configuration });
    expect(second?.configuration).toEqual(configuration);
    expect(second).not.toHaveProperty("model");
  });

  it("gives the chosen model without a repository too", async () => {
    await tested.service.create("demo", "Hello", "claude-haiku-5-5");
    await settle();
    expect(tested.gateway.turnAt(0).turn.model).toBe("claude-haiku-5-5");
  });

  it("refuses a model that the agent does not offer, and stores nothing", async () => {
    tested.gateway.notOffered.add("gpt-5.5");
    const failure: unknown = await tested.service
      .create("demo", "Hello", "gpt-5.5")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TurnRefusedError);
    expect(failure).toMatchObject({ reason: { code: "model_not_offered" } });
    expect(await tested.service.list()).toEqual([]);
  });

  it("says first why the agent takes no turn at all, whatever the model", async () => {
    tested.gateway.refused = { code: "agent_not_ready", message: "demo is not ready" };
    tested.gateway.notOffered.add("gpt-5.5");
    await expect(tested.service.create("demo", "Hello", "gpt-5.5")).rejects.toThrow(
      "demo is not ready",
    );
  });

  it("adds neither a configuration nor a model to the turn when there is none", async () => {
    await tested.service.create("demo", "Hello");
    await settle();
    expect(tested.gateway.turnAt(0).turn).not.toHaveProperty("configuration");
    expect(tested.gateway.turnAt(0).turn).not.toHaveProperty("model");
  });

  it("titles the conversation with the first line that is not blank, cut at 80 characters", async () => {
    const titleOf = async (text: string): Promise<string> =>
      (await tested.service.create("demo", text)).title;
    expect(await titleOf("\n  \r\n  Fix the build  \r\nplease")).toBe("Fix the build");
    expect(await titleOf("a".repeat(100))).toBe("a".repeat(80));
    expect(await titleOf(`${"a".repeat(79)}😀`)).toBe("a".repeat(79));
    expect(await titleOf("a\u0000b")).toBe("a\ufffdb");
  });

  it("stores nothing when the agent cannot take a turn", async () => {
    tested.gateway.refused = { code: "agent_offline", message: "demo is offline" };
    const failure: unknown = await tested.service
      .create("demo", "Hello")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TurnRefusedError);
    expect(failure).toMatchObject({ reason: tested.gateway.refused });
    expect(await tested.service.list()).toEqual([]);
    expect(tested.gateway.given).toEqual([]);
  });

  it("runs two conversations in parallel", async () => {
    const first = await tested.service.create("demo", "One");
    const second = await tested.service.create("demo", "Two");
    await settle();
    expect(tested.gateway.given.map((given) => given.turn.conversationId)).toEqual([
      first.id,
      second.id,
    ]);
  });

  it("stores the text in one event per 100 ms, and before the tool that follows it", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    listener.onEvent({ kind: "text_delta", text: "I " });
    listener.onEvent({ kind: "text_delta", text: "read" });
    await vi.advanceTimersByTimeAsync(99);
    expect(tested.store.storedEvents(id)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    listener.onEvent({ kind: "text_delta", text: " it." });
    listener.onEvent({ kind: "tool_started", toolUseId: "t1", name: "Read", summary: "a.ts" });
    listener.onEvent({ kind: "text_delta", text: "Done" });
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { number: 3, kind: "text", text: "I read" },
      { number: 4, kind: "text", text: " it." },
      { number: 5, kind: "tool_started", name: "Read" },
      { number: 6, kind: "text", text: "Done" },
      { number: 7, kind: "turn_completed" },
    ]);
  });

  it("publishes each event once it is stored, in order", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    const isStored: boolean[] = [];
    tested.events.subscribe(id, {
      onEvent: (event) => {
        isStored.push(tested.store.storedEvents(id).at(-1)?.number === event.number);
      },
      onClose: () => {},
    });
    const received = followed(tested.events, id);
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    const append = vi.spyOn(tested.store, "append");
    let store = (): void => {};
    append.mockImplementationOnce(async (...call) => {
      await new Promise<void>((resolve) => {
        store = resolve;
      });
      return tested.store.append(...call);
    });
    listener.onEvent({ kind: "context_lost" });
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(received.map((event) => event.kind)).toEqual(["turn_started"]);
    store();
    await settle();
    expect(received).toEqual(tested.store.storedEvents(id).slice(1));
    expect(isStored).toEqual([true, true, true]);
  });

  it("ignores what an agent reports after the end of its turn", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    listener.onEvent({ kind: "completed" });
    listener.onEvent({ kind: "text_delta", text: "late" });
    listener.onEvent({ kind: "stopped" });
    listener.onLost();
    await vi.advanceTimersByTimeAsync(200);
    expect(tested.store.storedEvents(id).map((event) => event.kind)).toEqual([
      "user_message",
      "turn_started",
      "turn_completed",
    ]);
  });

  it("fails the running and the waiting turns when the agent's connection is lost", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await tested.service.addTurn(id, "And then?");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    listener.onEvent({ kind: "text_delta", text: "Half" });
    listener.onLost();
    listener.onLost();
    await settle();
    const message = "The agent stopped, turn lost.";
    expect(tested.store.storedEvents(id).slice(3)).toMatchObject([
      { kind: "text", text: "Half" },
      { kind: "turn_failed", message },
      { kind: "turn_failed", message },
    ]);
    expect(tested.gateway.given).toHaveLength(1);
    expect(tested.gateway.stops).toEqual([]);
  });

  it("acknowledges each event once it is stored, a joined text by its last piece", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    const { listener, turn } = tested.gateway.turnAt(0);
    const { turnId } = turn;
    listener.onEvent({ kind: "text_delta", text: "Hel" });
    listener.onEvent({ kind: "text_delta", text: "lo" });
    await settle();
    expect(tested.gateway.acknowledged).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(tested.gateway.acknowledged).toEqual([{ turnId, sequence: 2 }]);
    tested.store.failure = "before";
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.acknowledged).toHaveLength(1);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tested.gateway.acknowledged.at(-1)).toEqual({ turnId, sequence: 3 });
    expect(tested.store.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_completed" });
  });

  it("acknowledges an event that was stored already, without storing nor showing it twice", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    listener.onEvent({ kind: "context_lost" }, 4);
    listener.onEvent({ kind: "context_lost" }, 4);
    await settle();
    expect(tested.store.storedEvents(id)).toHaveLength(3);
    expect(tested.gateway.acknowledged.map(({ sequence }) => sequence)).toEqual([4, 4]);
    expect(tested.gateway.abandoned).toEqual([]);
  });

  it("keeps a message waiting while the agent cannot start it, then starts it", async () => {
    tested.gateway.waiting = "not yet";
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS - 1);
    expect(tested.gateway.given).toEqual([]);
    expect(await tested.service.find(id)).toMatchObject({ state: "idle" });
    tested.gateway.change("another");
    tested.gateway.waiting = undefined;
    tested.gateway.change("demo");
    await settle();
    expect(tested.gateway.given.map(({ turn }) => turn.text)).toEqual(["One"]);
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS);
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.turnAt(1).turn.text).toBe("Two");
  });

  it("starts again, with the configuration of that moment, a turn that the agent never received", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    tested.gateway.configuration = { kind: "refused", message: "wrong profile" };
    tested.gateway.turnAt(0).listener.onNotReceived();
    await settle();
    expect(tested.gateway.given).toHaveLength(1);
    expect(tested.store.storedEvents(id)).toMatchObject([
      { kind: "user_message" },
      { kind: "turn_started" },
      { kind: "user_message" },
      { kind: "turn_started" },
      { kind: "turn_failed" },
      { kind: "turn_started" },
      { kind: "turn_failed" },
    ]);
  });

  it("gives such a turn three times at most, then fails it with the queue", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    for (const position of [0, 1, 2]) {
      expect(tested.gateway.turnAt(position).turn.text).toBe("One");
      tested.gateway.turnAt(position).listener.onNotReceived();
      await settle();
    }
    expect(tested.gateway.given).toHaveLength(3);
    const lost = { kind: "turn_failed", message: "The agent could not take this turn, turn lost." };
    expect(tested.store.storedEvents(id).slice(-2)).toMatchObject([lost, lost]);
  });

  it("stops at once such a turn when the user had asked to, and starts the message sent since", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    const { turn, listener } = tested.gateway.turnAt(0);
    await tested.service.stop(id, turn.turnId);
    await tested.service.addTurn(id, "Three");
    listener.onNotReceived();
    await settle();
    expect(tested.store.storedEvents(id)).toContainEqual(
      expect.objectContaining({ kind: "turn_stopped", turnId: turn.turnId }),
    );
    expect(tested.gateway.turnAt(1).turn.text).toBe("Three");
  });

  it("keeps such a turn first in the queue while its agent cannot take it", async () => {
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    tested.gateway.waiting = "not yet";
    tested.gateway.turnAt(0).listener.onNotReceived();
    await settle();
    tested.gateway.waiting = undefined;
    tested.gateway.change("demo");
    await settle();
    expect(tested.gateway.turnAt(1).turn.text).toBe("One");
  });

  it("fails the messages that wait for 15 minutes, with the last reason", async () => {
    tested.gateway.waiting = "first reason";
    const { id } = await tested.service.create("demo", "One");
    await tested.service.addTurn(id, "Two");
    await settle();
    tested.gateway.waiting = "last reason";
    tested.gateway.change("demo");
    await vi.advanceTimersByTimeAsync(WAIT_TIMEOUT_MS);
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "turn_failed", message: "last reason" },
      { kind: "turn_failed", message: "last reason" },
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails the turn once when the connection is lost while it is given", async () => {
    tested.gateway.onStart = (given) => {
      given.listener.onEvent({ kind: "context_lost" });
      given.listener.onLost();
    };
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    expect(tested.store.storedEvents(id).map((event) => event.kind)).toEqual([
      "user_message",
      "turn_started",
      "context_lost",
      "turn_failed",
    ]);
  });

  it("fails the turn when the gateway throws", async () => {
    tested.gateway.onStart = () => {
      throw new Error("socket");
    };
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    expect(tested.store.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_failed" });
  });

  it("writes an event again until the database takes it: the turn goes on, each event once and in order", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    const received = followed(tested.events, id);
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    tested.store.failure = "before";
    listener.onEvent({ kind: "text_delta", text: "One" });
    listener.onEvent({ kind: "context_lost" });
    await vi.advanceTimersByTimeAsync(10_000);
    listener.onEvent({ kind: "text_delta", text: "Two" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tested.store.storedEvents(id)).toHaveLength(2);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(1_000);
    listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.stops).toEqual([]);
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "text", text: "One" },
      { kind: "context_lost" },
      { kind: "text", text: "Two" },
      { kind: "turn_completed" },
    ]);
    expect(received).toEqual(tested.store.storedEvents(id).slice(1));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the end of a turn that the database could not take at once", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await tested.service.addTurn(id, "And then?");
    await settle();
    tested.store.failure = "before";
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await vi.advanceTimersByTimeAsync(5_000);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tested.store.storedEvents(id).slice(3)).toMatchObject([
      { kind: "turn_completed" },
      { kind: "turn_started" },
    ]);
    expect(tested.gateway.turnAt(1).turn.text).toBe("And then?");
  });

  it("stores what the agent said before its connection was lost, then the loss, once the database is back", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    const { listener } = tested.gateway.turnAt(0);
    tested.store.failure = "before";
    listener.onEvent({ kind: "context_lost" });
    await settle();
    listener.onLost();
    await vi.advanceTimersByTimeAsync(5_000);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "context_lost" },
      { kind: "turn_failed", message: "The agent stopped, turn lost." },
    ]);
  });

  it("starts a stored message once the database is back, with the configuration of that moment", async () => {
    const startNextTurn = vi.spyOn(tested.store, "startNextTurn");
    startNextTurn.mockRejectedValueOnce(new StoreUnavailableError("unknown", false));
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    expect(tested.gateway.given).toEqual([]);
    const configuration = { commit: COMMIT, settings: SETTINGS, subagents: [], files: [] };
    tested.gateway.configuration = { kind: "ready", configuration };
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tested.gateway.turnAt(0).turn).toMatchObject({ text: "Hello", configuration });
    expect(tested.store.storedEvents(id)[1]).toMatchObject({
      kind: "turn_started",
      commit: COMMIT,
    });
  });

  it("never writes again an event that may have been stored", async () => {
    await tested.service.create("demo", "Hello");
    await settle();
    const append = vi.spyOn(tested.store, "append");
    append.mockRejectedValueOnce(new StoreUnavailableError("57P01", true));
    tested.gateway.turnAt(0).listener.onEvent({ kind: "context_lost" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(append).toHaveBeenCalledTimes(1);
    expect(tested.gateway.stops).toHaveLength(1);
  });

  it("stops the agent when an event cannot be stored for 30 s, and records the failure 5 s later", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    const received = followed(tested.events, id);
    await settle();
    const { listener, turn } = tested.gateway.turnAt(0);
    tested.store.failure = "before";
    listener.onEvent({ kind: "context_lost" });
    listener.onEvent({ kind: "completed" });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(tested.gateway.stops).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(tested.gateway.stops).toEqual([{ agent: "demo", turnId: turn.turnId }]);
    await vi.advanceTimersByTimeAsync(4_000);
    tested.store.failure = "none";
    expect(tested.store.storedEvents(id)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "turn_failed", message: "The database was unavailable, turn lost." },
    ]);
    expect(received).toEqual(tested.store.storedEvents(id).slice(1));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps retrying while the database is down, and keeps the reason of a lost connection", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    tested.store.failure = "before";
    tested.gateway.turnAt(0).listener.onLost();
    await vi.advanceTimersByTimeAsync(60_000);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tested.store.storedEvents(id).slice(2)).toMatchObject([
      { kind: "turn_failed", message: "The agent stopped, turn lost." },
    ]);
  });

  it("publishes what was stored although the database reported a failure", async () => {
    const { id } = await tested.service.create("demo", "Hello");
    const received = followed(tested.events, id);
    await settle();
    tested.store.failure = "after_commit";
    tested.gateway.turnAt(0).listener.onEvent({ kind: "completed" });
    await vi.advanceTimersByTimeAsync(1_000);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(received.map((event) => event.kind)).toEqual(["turn_started", "turn_completed"]);
  });

  it("fails the turn that could not be marked running", async () => {
    const start = vi.spyOn(tested.store, "startNextTurn");
    start.mockImplementationOnce(async (conversationId) => {
      tested.store.failure = "after_commit";
      return tested.store.startNextTurn(conversationId);
    });
    const { id } = await tested.service.create("demo", "Hello");
    await settle();
    expect(await tested.service.find(id).catch((error: unknown) => error)).toBeInstanceOf(
      StoreUnavailableError,
    );
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tested.gateway.given).toEqual([]);
    expect(await tested.service.find(id)).toMatchObject({ state: "idle" });
    expect(tested.store.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_failed" });
  });

  it("forgets a conversation whose creation failed", async () => {
    const create = tested.store.create.bind(tested.store);
    let id = "";
    // Stored all the same, so that a message can ask what the core still knows of it.
    vi.spyOn(tested.store, "create").mockImplementationOnce(async (input) => {
      id = input.id;
      await create(input);
      throw new StoreUnavailableError("unknown", false);
    });
    await expect(tested.service.create("demo", "Hello")).rejects.toThrow(StoreUnavailableError);
    await settle();
    const lastEventNumber = vi.spyOn(tested.store, "lastEventNumber");
    await tested.service.addTurn(id, "Two");
    expect(lastEventNumber).toHaveBeenCalledTimes(1);
  });

  it("tells the gateway to abandon the turns that the core ends itself, and those only", async () => {
    await tested.service.create("demo", "Hello");
    await tested.service.create("demo", "Hello");
    await settle();
    const [lost, completed] = [tested.gateway.turnAt(0), tested.gateway.turnAt(1)];
    completed.listener.onEvent({ kind: "completed" });
    await settle();
    expect(tested.gateway.abandoned).toEqual([]);
    vi.spyOn(tested.store, "append").mockRejectedValueOnce(new StoreUnavailableError("x", true));
    lost.listener.onEvent({ kind: "context_lost" });
    await settle();
    expect(tested.gateway.abandoned).toEqual([lost.turn.turnId]);
  });

  it("never runs a message it reported as not stored", async () => {
    tested.store.failure = "after_commit";
    await expect(tested.service.create("demo", "Hello")).rejects.toThrow(StoreUnavailableError);
    tested.store.failure = "none";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tested.gateway.given).toEqual([]);
    const [id = ""] = tested.store.storedIds();
    expect(tested.store.storedEvents(id).map((event) => event.kind)).toEqual([
      "user_message",
      "turn_failed",
    ]);
  });
});
