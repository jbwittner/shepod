import { afterEach, describe, expect, it, vi } from "vitest";

import { collectTurn } from "../../codex.ts";
import { connectFakeServer, type FakeServer } from "../helpers.ts";

/** One delta of an agent message. */
function textDelta(delta: string, threadId = "thread-1", turnId = "turn-1"): unknown {
  return { method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "i", delta } };
}

/** The start or the end of an item. */
function itemEvent(phase: "started" | "completed", type: string, turnId = "turn-1"): unknown {
  return {
    method: `item/${phase}`,
    params: { threadId: "thread-1", turnId, item: { type, id: `${type}-1` } },
  };
}

/** The end of a turn. */
function turnCompleted(status = "completed", threadId = "thread-1", turnId = "turn-1"): unknown {
  return { method: "turn/completed", params: { threadId, turn: { id: turnId, status } } };
}

/** Answers turn/start with the id of the turn. */
async function acceptTurn(server: FakeServer): Promise<void> {
  await server.answer("turn/start", { turn: { id: "turn-1", status: "inProgress" } });
}

const PARAMS = { threadId: "thread-1", text: "Say hello." };

describe("collectTurn", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the turn with the text and the settings", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, { ...PARAMS, settings: { effort: "low" } });

    expect(server.readWritten()).toEqual([
      {
        id: 1,
        method: "turn/start",
        params: {
          threadId: "thread-1",
          input: [{ type: "text", text: "Say hello.", text_elements: [] }],
          effort: "low",
        },
      },
    ]);
    await acceptTurn(server);
    await server.send(turnCompleted("interrupted"));
    expect(await turn).toMatchObject({ status: "interrupted", turnId: "turn-1" });
  });

  it("joins the text of the deltas", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS);
    await acceptTurn(server);
    await server.send(textDelta("Hel"));
    await server.send(textDelta("lo"));
    await server.send(turnCompleted());

    expect((await turn).text).toBe("Hello");
  });

  it("lists each item once, even one that only ended", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS);
    await acceptTurn(server);
    await server.send(itemEvent("started", "commandExecution"));
    await server.send(itemEvent("completed", "commandExecution"));
    await server.send(itemEvent("completed", "agentMessage"));
    await server.send(turnCompleted());

    expect((await turn).itemTypes).toEqual(["commandExecution", "agentMessage"]);
  });

  it("ignores the events of another thread", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS);
    await server.send(textDelta("early", "thread-2", "turn-1"));
    await acceptTurn(server);
    await server.send(textDelta("other", "thread-2", "turn-2"));
    await server.send(turnCompleted("failed", "thread-2", "turn-2"));
    await server.send(textDelta("mine"));
    await server.send(turnCompleted());

    expect(await turn).toEqual({
      status: "completed",
      turnId: "turn-1",
      text: "mine",
      itemTypes: [],
      notifications: [textDelta("mine"), turnCompleted()],
    });
  });

  it("ignores the events of another turn of its thread", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS);
    await server.send(turnCompleted("interrupted", "thread-1", "turn-0"));
    await acceptTurn(server);
    await server.send(textDelta("late", "thread-1", "turn-0"));
    await server.send(turnCompleted());

    expect(await turn).toMatchObject({ status: "completed", text: "" });
  });

  it("keeps the events that arrive before the answer to turn/start", async () => {
    const server = connectFakeServer();
    const onItemStarted = vi.fn();
    const turn = collectTurn(server.client, PARAMS, { onItemStarted });
    await server.send(itemEvent("started", "agentMessage"));
    await server.send(textDelta("early"));
    await server.send(turnCompleted());
    await acceptTurn(server);

    expect(await turn).toMatchObject({
      status: "completed",
      text: "early",
      itemTypes: ["agentMessage"],
    });
    expect(onItemStarted.mock.calls).toEqual([["agentMessage", "turn-1"]]);
  });

  it("tells each item that starts, while the turn runs", async () => {
    const server = connectFakeServer();
    const onItemStarted = vi.fn();
    const turn = collectTurn(server.client, PARAMS, { onItemStarted });
    await acceptTurn(server);
    await server.send(itemEvent("started", "commandExecution"));

    expect(onItemStarted.mock.calls).toEqual([["commandExecution", "turn-1"]]);
    await server.send(turnCompleted());
    await turn;
  });

  it("rejects after its timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS, { timeoutMs: 50 });
    const rejection = expect(turn).rejects.toThrow("the turn did not end in 50 ms");
    await acceptTurn(server);

    vi.advanceTimersByTime(50);

    await rejection;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects at once when app-server stops during the turn", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS);
    const rejection = expect(turn).rejects.toThrow("app-server stopped during the turn");
    await acceptTurn(server);

    server.output.end();

    await rejection;
  });

  it("rejects when an event of the turn cannot be read", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS);
    const rejection = expect(turn).rejects.toThrow("delta");
    await acceptTurn(server);

    await server.send({
      method: "item/agentMessage/delta",
      params: { threadId: "thread-1", turnId: "turn-1", itemId: "i", delta: 1 },
    });

    await rejection;
  });

  it("rejects with what onItemStarted throws", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS, {
      onItemStarted: () => {
        throw new Error("no such process");
      },
    });
    const rejection = expect(turn).rejects.toThrow("no such process");
    await acceptTurn(server);

    await server.send(itemEvent("started", "commandExecution"));

    await rejection;
  });

  it("rejects when turn/start is refused", async () => {
    const server = connectFakeServer();
    const turn = collectTurn(server.client, PARAMS);
    const rejection = expect(turn).rejects.toMatchObject({ code: -32600, method: "turn/start" });

    await server.send({ id: 1, error: { code: -32600, message: "no such thread" } });

    await rejection;
  });
});
