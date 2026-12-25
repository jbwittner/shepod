import { afterEach, describe, expect, it, vi } from "vitest";

import { CodexRequestError } from "../../src/drivers/codex-rpc.ts";
import {
  fakeAppServer,
  type Outcome,
  outcomeOf,
  settle,
  type TranscriptEntry,
  TURN_START_DELAY_MS,
} from "../helpers.ts";

/** Two conversations at once, as the prototype recorded them, reduced to their order. */
const TRANSCRIPT: TranscriptEntry[] = [
  { direction: "sent", message: { id: 1, method: "initialize", params: {} } },
  { direction: "received", message: { id: 1, result: {} } },
  { direction: "sent", message: { method: "initialized" } },
  { direction: "sent", message: { id: 2, method: "thread/start", params: {} } },
  { direction: "received", message: { method: "configWarning", params: {} } },
  { direction: "received", message: { id: 2, result: "thread a" } },
  { direction: "sent", message: { id: 3, method: "turn/start", params: {} } },
  { direction: "sent", message: { id: 4, method: "turn/start", params: {} } },
  { direction: "received", message: { id: 0, method: "item/tool/call", params: {} } },
  { direction: "sent", message: { id: 0, result: "tool" } },
  { direction: "received", message: { id: 4, result: "turn b" } },
  { direction: "received", message: { id: 3, error: { code: -5, message: "no" } } },
  { direction: "received", message: { method: "turn/completed", params: { turn: "b" } } },
];

afterEach(() => {
  vi.useRealTimers();
});

describe("fakeAppServer", () => {
  it("answers each method as the test chose, which it may change, and refuses the others", async () => {
    const server = fakeAppServer({ "account/read": () => ({ account: null }) });
    const { client } = await server.startCodex("/home/a");
    expect(await client.request("account/read", { refreshToken: false })).toEqual({
      account: null,
    });
    server.answer("account/read", (params) => ({ params }));
    expect(await client.request("account/read", 2)).toEqual({ params: 2 });
    server.answer("account/read", () => {
      throw new CodexRequestError("account/read", -7, "not now");
    });
    await expect(client.request("account/read", {})).rejects.toMatchObject({ code: -7 });
    await expect(client.request("model/list", {})).rejects.toThrow(
      "the test gives no answer to model/list",
    );
    expect(server.requests.map((request) => request.method)).toEqual([
      "account/read",
      "account/read",
      "account/read",
      "model/list",
    ]);
    expect(server.requests[0]?.params).toEqual({ refreshToken: false });
  });

  it("gives an answer when the test resolves it, in one settle() with fake timers", async () => {
    vi.useFakeTimers();
    const answer = Promise.withResolvers<string>();
    const server = fakeAppServer({ "account/read": () => answer.promise });
    const { client } = await server.startCodex("/home/a");
    const received = vi.fn();
    void client.request("account/read", {}).then(received);
    await settle();
    expect(received).not.toHaveBeenCalled();
    answer.resolve("late");
    await settle();
    expect(received).toHaveBeenCalledWith("late");
  });

  it("gives the notifications of the test to the process that runs", async () => {
    const server = fakeAppServer();
    expect(() => {
      server.notify("turn/started", {});
    }).toThrow("no Codex runs");
    const first = await server.startCodex("/home/a");
    server.end();
    await first.ended;
    const second = await server.startCodex("/home/a");
    const listener = vi.fn();
    second.client.onNotification(listener);
    server.notify("turn/started", { turn: 1 });
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalledWith("turn/started", { turn: 1 });
    });
  });

  it("refuses to interrupt a turn before it starts, a little after its answer, and once it ended", async () => {
    vi.useFakeTimers();
    const turn = { id: "turn-1" };
    const server = fakeAppServer({ "turn/start": () => ({ turn }), "turn/interrupt": () => 1 });
    const starting = server.startCodex("/home/a");
    await settle();
    const { client } = await starting;
    const listener = vi.fn();
    client.onNotification(listener);
    const params = { threadId: "thread-1" };
    /** Asks for the interruption, and gives its result. */
    async function interrupt(): Promise<Outcome<unknown>> {
      const outcome = outcomeOf(client.request("turn/interrupt", params));
      await settle();
      return outcome;
    }
    void client.request("turn/start", params);
    await settle();
    expect(await interrupt()).toEqual({ error: "no active turn to interrupt" });
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    expect(listener.mock.calls).toEqual([["turn/started", { ...params, turn }]]);
    expect(await interrupt()).toEqual({ value: 1 });
    server.notify("turn/completed", { ...params, turn });
    expect(await interrupt()).toEqual({ error: "no active turn to interrupt" });
    server.holdTurnStarts();
    void client.request("turn/start", params);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await interrupt()).toEqual({ error: "no active turn to interrupt" });
    server.notify("turn/started", { ...params, turn });
    expect(await interrupt()).toEqual({ value: 1 });
  });

  it("takes a text for a turn from the answer to its start until its end, and for no other", async () => {
    vi.useFakeTimers();
    const turn = { id: "turn-1" };
    const server = fakeAppServer({ "turn/start": () => ({ turn }) });
    const starting = server.startCodex("/home/a");
    await settle();
    const { client } = await starting;
    /** Gives a text to this turn, and gives the result. */
    async function steer(expectedTurnId: string): Promise<Outcome<unknown>> {
      const params = { threadId: "thread-1", expectedTurnId };
      const outcome = outcomeOf(client.request("turn/steer", params));
      await settle();
      return outcome;
    }
    expect(await steer("turn-1")).toEqual({ error: "no active turn to steer" });
    server.holdTurnStarts();
    void client.request("turn/start", { threadId: "thread-1" });
    await settle();
    expect(await steer("turn-1")).toEqual({ value: { turnId: "turn-1" } });
    server.notify("turn/started", { threadId: "thread-1", turn });
    expect(await steer("turn-1")).toEqual({ value: { turnId: "turn-1" } });
    expect(await steer("turn-0")).toEqual({
      error: "expected active turn id `turn-0` but found `turn-1`",
    });
    server.notify("turn/completed", { threadId: "thread-1", turn });
    expect(await steer("turn-1")).toEqual({ error: "no active turn to steer" });
  });

  it("ends the process: the requests reject, and a later answer changes nothing", async () => {
    const answer = Promise.withResolvers<string>();
    const server = fakeAppServer({ "turn/start": () => answer.promise });
    const codex = await server.startCodex("/home/a");
    const failure = expect(codex.client.request("turn/start", {})).rejects.toThrow("codex ended");
    server.end();
    await codex.ended;
    await failure;
    answer.resolve("late");
    await codex.close();
    expect(server.starts[0]?.isRunning()).toBe(false);
    expect(server.starts[0]?.wasClosed()).toBe(false);
  });

  it("counts the starts, with their home, their requests and who closed them", async () => {
    const server = fakeAppServer({ "account/read": () => 1 });
    const first = await server.startCodex("/home/a");
    await first.client.request("account/read", {});
    await first.close();
    await server.startCodex("/home/b");
    expect(server.starts.map((start) => start.home)).toEqual(["/home/a", "/home/b"]);
    expect(server.starts.map((start) => start.requests.length)).toEqual([1, 0]);
    expect(server.starts.map((start) => start.wasClosed())).toEqual([true, false]);
    expect(server.starts.map((start) => start.isRunning())).toEqual([false, true]);
  });

  it("does not start when the test refuses to initialize it", async () => {
    const server = fakeAppServer({
      initialize: () => {
        throw new Error("broken");
      },
    });
    await expect(server.startCodex("/home/a")).rejects.toThrow("broken");
    expect(server.starts).toHaveLength(1);
    expect(server.starts[0]?.isRunning()).toBe(false);
  });

  it("replays a transcript in its order, each answer with the id of the real request", async () => {
    const server = fakeAppServer({ "account/read": () => "chosen" });
    server.replay(TRANSCRIPT);
    const { client } = await server.startCodex("/home/a");
    const order: string[] = [];
    client.onNotification((method) => order.push(method));
    // A request that the transcript does not have moves the ids, and is answered by the test.
    expect(await client.request("account/read", {})).toBe("chosen");
    expect(await client.request("thread/start", {})).toBe("thread a");
    expect(order).toEqual(["configWarning"]);
    const refused = client.request("turn/start", {}).catch((error: unknown) => error);
    const accepted = client.request("turn/start", {});
    expect(await accepted).toBe("turn b");
    expect(await refused).toMatchObject({ code: -5, message: "no" });
    expect(order).toEqual(["configWarning", "turn/completed"]);
  });

  it("passes over the requests that are never sent, once a later one is", async () => {
    const server = fakeAppServer();
    server.replay(TRANSCRIPT);
    const { client } = await server.startCodex("/home/a");
    const answers = [client.request("turn/start", {}), client.request("turn/start", {})];
    const results = await Promise.allSettled(answers);
    expect(results.map((result) => result.status)).toEqual(["rejected", "fulfilled"]);
  });
});
