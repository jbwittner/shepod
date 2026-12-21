import { CloseCode, PROTOCOL_VERSION, WelcomeSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

import { HEARTBEAT_INTERVAL_MS } from "../../../src/agents/agent-socket.ts";
import {
  connectAgent,
  exchange,
  helloOf,
  nextMessage,
  nextPingOrClose,
  roundTrip,
  type RunningAgentServer,
  spyListener,
  startAgentServer,
  turnStartOf,
} from "../../helpers.ts";

let running: RunningAgentServer | undefined;

afterEach(async () => {
  await running?.agents.close();
  running = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createAgentServer", () => {
  it("welcomes an agent with its token and a valid hello, and lists it online", async () => {
    running = await startAgentServer();
    const result = await exchange(running.url, "token-demo", helloOf());
    expect(WelcomeSchema.parse(result.welcome)).toEqual({
      type: "welcome",
      protocolVersion: PROTOCOL_VERSION,
    });
    expect(running.registry.list()).toMatchObject([{ name: "demo", state: "online" }]);
  });

  it("refuses an unknown token with 401", async () => {
    running = await startAgentServer();
    expect(await exchange(running.url, "wrong", helloOf())).toEqual({ status: 401 });
  });

  it("refuses a hello that names another agent than the token", async () => {
    running = await startAgentServer();
    const result = await exchange(running.url, "token-demo", helloOf({ agent: "other" }));
    expect(result).toEqual({ code: CloseCode.invalidHello });
  });

  it("refuses an incompatible contract version", async () => {
    running = await startAgentServer();
    const hello = helloOf({ protocolVersion: PROTOCOL_VERSION + 1 });
    const result = await exchange(running.url, "token-demo", hello);
    expect(result).toEqual({ code: CloseCode.incompatibleVersion });
  });

  it("refuses a second instance of a connected agent", async () => {
    running = await startAgentServer();
    await exchange(running.url, "token-demo", helloOf());
    const secondInstance = helloOf({ instanceId: "9b2f1c3e-1111-4a2b-8c3d-123456789abc" });
    const result = await exchange(running.url, "token-demo", secondInstance);
    expect(result).toEqual({ code: CloseCode.alreadyConnected });
  });

  it("keeps an agent that answers the pings connected", async () => {
    // Only the heartbeat is faked: the sockets and the hello's timeout stay real.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);

    const firstPing = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await firstPing).toBe("ping");
    await roundTrip(agent);

    const secondPing = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await secondPing).toBe("ping");
    expect(running.registry.list()).toMatchObject([{ name: "demo", state: "online" }]);
  });

  it("cuts an agent that did not answer the previous ping", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), false);

    const firstPing = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await firstPing).toBe("ping");
    await roundTrip(agent);

    const cut = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await cut).toBe(1006);
  });

  it("sends a turn to the agent, and gives its events to the turn's listener", async () => {
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    const turn = turnStartOf();
    const listener = spyListener();
    const received = nextMessage(agent);
    expect(running.turns.start("demo", turn, listener)).toBe(true);
    expect(await received).toEqual(turn);
    const event = { kind: "text_delta", text: "Hello" };
    agent.send(JSON.stringify({ type: "turn_event", turnId: turn.turnId, event }));
    await roundTrip(agent);
    expect(listener.onEvent).toHaveBeenCalledExactlyOnceWith(event);
  });

  it("keeps what the hello says the agent misses, and nothing when it says nothing", async () => {
    running = await startAgentServer();
    await connectAgent(running.url, "token-demo", helloOf({ missing: ["HOME"] }), true);
    expect(running.registry.find("demo")?.missing).toEqual(["HOME"]);
    await connectAgent(running.url, "token-demo", helloOf(), true);
    expect(running.registry.find("demo")?.missing).toEqual([]);
  });

  it("logs an invalid message without its content, and keeps the connection", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    const turn = turnStartOf();
    const listener = spyListener();
    running.turns.start("demo", turn, listener);
    agent.send("not JSON, a-private-text");
    agent.send(JSON.stringify({ type: "turn_event", turnId: turn.turnId, "a-private-text": 1 }));
    await roundTrip(agent);
    const lines = output.mock.calls.map(([line]) => String(line));
    expect(lines.filter((line) => line.includes("invalid message from agent"))).toHaveLength(2);
    expect(lines.join()).not.toContain("a-private-text");
    expect(listener.onEvent).not.toHaveBeenCalled();
    expect(agent.readyState).toBe(WebSocket.OPEN);
  });

  it("says each turn of a closed socket is lost, once", async () => {
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    const first = spyListener();
    const second = spyListener();
    running.turns.start("demo", turnStartOf(), first);
    running.turns.start("demo", turnStartOf(), second);
    agent.close();
    await vi.waitFor(() => {
      expect(second.onLost).toHaveBeenCalled();
    });
    expect(first.onLost).toHaveBeenCalledTimes(1);
    expect(second.onLost).toHaveBeenCalledTimes(1);
  });

  it("loses the turns of a replaced connection at once, though its socket stays open", async () => {
    running = await startAgentServer();
    const lose = vi.spyOn(running.turns, "lose");
    const old = await connectAgent(running.url, "token-demo", helloOf(), true);
    const turn = turnStartOf();
    const listener = spyListener();
    running.turns.start("demo", turn, listener);
    // A paused socket never reads the closing handshake, so the core waits for its answer.
    old.pause();
    const next = await connectAgent(running.url, "token-demo", helloOf(), true);
    expect(listener.onLost).toHaveBeenCalledTimes(1);

    const event = { kind: "completed" };
    old.send(JSON.stringify({ type: "turn_event", turnId: turn.turnId, event }));
    const closed = new Promise((resolve) => {
      old.once("close", resolve);
    });
    old.resume();
    await closed;
    // The second call is the old socket's close: it finds nothing left to lose.
    await vi.waitFor(() => {
      expect(lose).toHaveBeenCalledTimes(2);
    });
    expect(listener.onEvent).not.toHaveBeenCalled();
    expect(listener.onLost).toHaveBeenCalledTimes(1);
    next.close();
  });

  it("leaves the turns of a connected agent when a second instance is refused", async () => {
    running = await startAgentServer();
    await connectAgent(running.url, "token-demo", helloOf(), true);
    const listener = spyListener();
    running.turns.start("demo", turnStartOf(), listener);
    const secondInstance = helloOf({ instanceId: "9b2f1c3e-1111-4a2b-8c3d-123456789abc" });
    await exchange(running.url, "token-demo", secondInstance);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("does not take a turn once the socket is closing", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    agent.pause();
    running.registry.find("demo")?.close(1000, "test");
    const listener = spyListener();
    expect(running.turns.start("demo", turnStartOf(), listener)).toBe(false);
    agent.terminate();
  });
});
