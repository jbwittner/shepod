import { errorMonitor } from "node:events";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";

import {
  CloseCode,
  ConfigurationMessageSchema,
  HEARTBEAT_INTERVAL_MS,
  PROTOCOL_VERSION,
  TurnStartSchema,
  WelcomeSchema,
} from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

import { ConfigurationSender } from "../../../src/agents/configuration-sender.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { readCoreTokens } from "../../../src/config/secrets.ts";
import { ConversationsService } from "../../../src/conversations/conversations.service.ts";
import { EventStream } from "../../../src/conversations/event-stream.ts";
import {
  collectMessages,
  configurationUnderTest,
  connectAgent,
  contentsOf,
  DEFAULT_MODEL,
  exchange,
  helloOf,
  InMemoryConversationStore,
  newConversation,
  NEXT_COMMIT,
  nextMessage,
  nextPingOrClose,
  readCoreMessageContract,
  readyConfiguration,
  roundTrip,
  type RunningAgentServer,
  SETTINGS,
  skillDocument,
  spyListener,
  startAgentServer,
  tokensFile,
  turnAttachment,
  turnStartOf,
} from "../../helpers.ts";

/** An upgrade request as a peer without a token sends it. */
const UPGRADE_WITHOUT_TOKEN =
  "GET / HTTP/1.1\r\nHost: core\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n";

/** The largest message the core reads from an agent. */
const ONE_MEBIBYTE = 1024 * 1024;

/** A turn that the core does not follow. */
const UNKNOWN_TURN_ID = "11111111-1111-4111-8111-111111111111";

/** How long the core waits for the hello. */
const HELLO_TIMEOUT_MS = 5_000;

/** How long the core's main gives the whole shutdown before it forces the exit. */
const FORCED_EXIT_DELAY_MS = 10_000;

/** Time given to a reset to reach the other side of a local connection: at once on Linux, not on macOS. */
const RESET_DELIVERY_MS = 20;

/** Blocks this process, so that the server cannot read meanwhile what reached its connections. */
function block(delayMs: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
}

/** What the agent "demo" sends with a plain request. */
const DEMO_HEADERS = { authorization: "Bearer token-demo" };

/** The address of the agents' port for a plain request. */
function httpUrl({ url }: RunningAgentServer): string {
  return url.replace("ws:", "http:");
}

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
      turns: [],
    });
    expect(running.registry.list()).toMatchObject([{ name: "demo", state: "online" }]);
  });

  it("refuses an unknown token with 401", async () => {
    running = await startAgentServer();
    expect(await exchange(running.url, "wrong", helloOf())).toEqual({ status: 401 });
  });

  it("welcomes an agent added to the tokens' file while it runs, without cutting the others", async () => {
    const file = tokensFile("demo=token-of-demo");
    const readTokens = (): Map<string, string> => readCoreTokens({ SHEPOD_CORE_TOKENS_FILE: file });
    const registry = new AgentRegistry(readTokens(), readTokens);
    running = await startAgentServer(undefined, registry);
    const demo = await connectAgent(running.url, "token-of-demo", helloOf(), true);
    const other = helloOf({ agent: "other" });
    expect(await exchange(running.url, "token-of-other", other)).toEqual({ status: 401 });

    writeFileSync(file, "demo=token-of-demo,other=token-of-other");
    const result = await exchange(running.url, "token-of-other", other);
    expect(WelcomeSchema.parse(result.welcome).type).toBe("welcome");
    await roundTrip(demo);
    expect(running.registry.list()).toMatchObject([
      { name: "demo", state: "online" },
      { name: "other", state: "online" },
    ]);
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

  it("tells a newer agent its version is incompatible, even when its hello has unknown fields", async () => {
    running = await startAgentServer();
    const agent = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    agent.on("open", () => {
      const version = PROTOCOL_VERSION + 1;
      agent.send(JSON.stringify({ ...helloOf({ protocolVersion: version }), newField: true }));
    });
    const refusal = await new Promise((resolve) => {
      agent.once("close", (code, reason) => {
        resolve({ code, reason: reason.toString() });
      });
    });
    expect(refusal).toEqual({
      code: CloseCode.incompatibleVersion,
      reason: `incompatible contract version ${PROTOCOL_VERSION + 1}, core speaks ${PROTOCOL_VERSION}`,
    });
  });

  it.each([PROTOCOL_VERSION, PROTOCOL_VERSION - 1])(
    "refuses an unknown field in a hello of version %i, which it supports",
    async (protocolVersion) => {
      running = await startAgentServer();
      const hello = { ...helloOf({ protocolVersion }), newField: true };
      const result = await exchange(running.url, "token-demo", hello);
      expect(result).toEqual({ code: CloseCode.invalidHello });
    },
  );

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
    running.turns.start("demo", turn, listener);
    expect(await received).toEqual(turn);
    const event = { kind: "text_delta", text: "Hello" };
    agent.send(JSON.stringify({ type: "turn_event", turnId: turn.turnId, sequence: 1, event }));
    await roundTrip(agent);
    expect(listener.onEvent).toHaveBeenCalledExactlyOnceWith(event, 1);
  });

  it("keeps what the hello says the agent misses, and nothing when it says nothing", async () => {
    running = await startAgentServer();
    await connectAgent(running.url, "token-demo", helloOf({ missing: ["HOME"] }), true);
    expect(running.registry.find("demo")?.missing).toEqual(["HOME"]);
    await connectAgent(running.url, "token-demo", helloOf(), true);
    expect(running.registry.find("demo")?.missing).toEqual([]);
  });

  it("keeps the provider and the model that the hello names", async () => {
    running = await startAgentServer();
    const hello = helloOf({ provider: "claude-code", model: DEFAULT_MODEL });
    await connectAgent(running.url, "token-demo", hello, true);
    expect(running.registry.list()).toMatchObject([
      { provider: "claude-code", model: DEFAULT_MODEL },
    ]);
  });

  it("takes the turns of an agent as soon as it says that nothing is missing any more", async () => {
    running = await startAgentServer();
    const hello = helloOf({ missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] });
    const agent = await connectAgent(running.url, "token-demo", hello, true);
    const connection = running.registry.find("demo");
    expect(running.turns.refusal("demo")?.code).toBe("agent_not_ready");

    agent.send(JSON.stringify({ type: "agent_update", missing: [] }));
    await roundTrip(agent);
    expect(running.turns.refusal("demo")).toBeUndefined();
    expect(running.registry.find("demo")).toBe(connection);
  });

  it("logs a malformed update once, without its content, and changes nothing", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const hello = helloOf({ missing: ["HOME"] });
    const agent = await connectAgent(running.url, "token-demo", hello, true);
    const malformed = { type: "agent_update", missing: [], models: ["a-private-text"] };
    agent.send(JSON.stringify(malformed));
    agent.send(JSON.stringify(malformed));
    await roundTrip(agent);

    const lines = output.mock.calls.map(([line]) => String(line));
    expect(lines.filter((line) => line.includes("invalid message from agent"))).toHaveLength(1);
    expect(lines.join()).not.toContain("a-private-text");
    expect(running.registry.find("demo")?.missing).toEqual(["HOME"]);
  });

  it("logs the first invalid message without its content, and keeps the connection", async () => {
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
    expect(lines.filter((line) => line.includes("invalid message from agent"))).toHaveLength(1);
    expect(lines.join()).not.toContain("a-private-text");
    expect(listener.onEvent).not.toHaveBeenCalled();
    expect(agent.readyState).toBe(WebSocket.OPEN);
    agent.close();
    await vi.waitFor(() => {
      // A connection of an earlier test may log its end here too: any line may be this one's.
      const logged = output.mock.calls.map(([line]) => String(line)).join("\n");
      expect(logged).toMatch(/"msg":"agent disconnected".*"invalidMessages":2/);
    });
  });

  it("keeps the turns of a closed socket, and goes on with them at the next hello", async () => {
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    const turn = turnStartOf();
    const { turnId } = turn;
    const listener = spyListener();
    running.turns.start("demo", turn, listener);
    agent.terminate();
    await vi.waitFor(() => {
      expect(running?.registry.find("demo")).toBeUndefined();
    });
    const hello = helloOf({ turns: [turnId, UNKNOWN_TURN_ID] });
    const { welcome } = await exchange(running.url, "token-demo", hello);
    expect(welcome).toMatchObject({ turns: [{ turnId, sequence: 0 }] });
    expect(listener.onLost).not.toHaveBeenCalled();
    running.turns.onModuleDestroy();
  });

  it.each([
    ["loses at once the turns of an agent that shuts down", "agent shutting down", 1],
    ["keeps them when the same code comes from a proxy that restarts", "", 0],
  ])("%s", async (_, reason, losses) => {
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    const disconnect = vi.spyOn(running.turns, "disconnect");
    const listener = spyListener();
    running.turns.start("demo", turnStartOf(), listener);
    agent.close(1001, reason);
    await vi.waitFor(() => {
      expect(disconnect).toHaveBeenCalledTimes(1);
    });
    expect(listener.onLost).toHaveBeenCalledTimes(losses);
    running.turns.onModuleDestroy();
  });

  it("moves the turns to the connection that replaces another, whose socket stays open", async () => {
    running = await startAgentServer();
    const disconnect = vi.spyOn(running.turns, "disconnect");
    const old = await connectAgent(running.url, "token-demo", helloOf(), true);
    const turn = turnStartOf();
    const { turnId } = turn;
    const listener = spyListener();
    running.turns.start("demo", turn, listener);
    // A paused socket never reads the closing handshake, so the core waits for its answer.
    old.pause();
    const hello = helloOf({ turns: [turnId] });
    const next = await connectAgent(running.url, "token-demo", hello, true);
    const event = { kind: "completed" };
    old.send(JSON.stringify({ type: "turn_event", turnId, sequence: 1, event }));
    const closed = new Promise((resolve) => {
      old.once("close", resolve);
    });
    old.resume();
    await closed;
    await vi.waitFor(() => {
      expect(disconnect).toHaveBeenCalledTimes(1);
    });
    expect(listener.onEvent).not.toHaveBeenCalled();
    next.send(JSON.stringify({ type: "turn_event", turnId, sequence: 1, event }));
    await roundTrip(next);
    expect(listener.onEvent).toHaveBeenCalledExactlyOnceWith(event, 1);
    expect(listener.onLost).not.toHaveBeenCalled();
    next.close();
  });

  it("answers the hello only once the turns of the former core are known", async () => {
    running = await startAgentServer(undefined, undefined, false);
    const agent = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    const messages = collectMessages(agent);
    await new Promise((resolve) => {
      agent.once("open", resolve);
    });
    agent.send(JSON.stringify(helloOf({ turns: [UNKNOWN_TURN_ID] })));
    agent.send(JSON.stringify({ type: "agent_update", missing: [] }));
    await roundTrip(agent);
    expect(messages).toEqual([]);
    expect(running.registry.find("demo")).toBeUndefined();
    running.turns.open();
    await roundTrip(agent);
    expect(messages).toEqual([{ type: "welcome", protocolVersion: PROTOCOL_VERSION, turns: [] }]);
    expect(running.registry.find("demo")).toBeDefined();
  });

  it("forgets a hello whose socket closed before the turns were known", async () => {
    running = await startAgentServer(undefined, undefined, false);
    const cancel = vi.fn<() => void>();
    vi.spyOn(running.turns, "whenOpen").mockReturnValue(cancel);
    const agent = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    await new Promise((resolve) => {
      agent.once("open", resolve);
    });
    agent.send(JSON.stringify(helloOf()));
    await roundTrip(agent);
    agent.terminate();
    await vi.waitFor(() => {
      expect(cancel).toHaveBeenCalledTimes(1);
    });
    expect(running.registry.find("demo")).toBeUndefined();
  });

  it("tells that the agent changed when it connects, and when it sends an update", async () => {
    running = await startAgentServer();
    const changed: string[] = [];
    running.turns.onChange((agent) => changed.push(agent));
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    expect(changed).toEqual(["demo"]);
    agent.send(JSON.stringify({ type: "agent_update", missing: [] }));
    await roundTrip(agent);
    expect(changed).toEqual(["demo", "demo"]);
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

  it("says that a turn given while the socket was closing was not received", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    agent.pause();
    running.registry.find("demo")?.close(1000, "test");
    const listener = spyListener();
    running.turns.start("demo", turnStartOf(), listener);
    await connectAgent(running.url, "token-demo", helloOf(), true);
    expect(listener.onNotReceived).toHaveBeenCalledTimes(1);
    expect(listener.onLost).not.toHaveBeenCalled();
    agent.terminate();
  });

  it("answers 401 to a peer without token, then frees its socket though the peer keeps it open", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const serverSockets: Duplex[] = [];
    running.agents.server.on("upgrade", (_request, socket) => {
      serverSockets.push(socket);
    });
    // allowHalfOpen: this peer does not close its side when the core closes its own.
    const port = Number(new URL(running.url).port);
    const peer = connect({ port, host: "127.0.0.1", allowHalfOpen: true }, () => {
      peer.write(UPGRADE_WITHOUT_TOKEN);
    });
    try {
      let answer = "";
      peer.on("data", (data) => {
        answer += data.toString();
      });
      await new Promise((resolve) => {
        peer.once("end", resolve);
      });
      expect(answer).toMatch(/^HTTP\/1\.1 401 Unauthorized\r\n/);
      await vi.waitFor(() => {
        expect(serverSockets.map((socket) => socket.destroyed)).toEqual([true]);
      });
    } finally {
      peer.destroy();
    }
  });

  it("survives a peer without token that resets the connection before its refusal is written", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const { server } = running.agents;
    const port = Number(new URL(running.url).port);
    const peer = connect(port, "127.0.0.1", () => {
      peer.write(UPGRADE_WITHOUT_TOKEN);
    });
    const errors: Error[] = [];
    const serverSocketClosed = new Promise<void>((resolve) => {
      // Before the core's own listener, so that it writes its refusal to a connection already reset.
      server.prependListener("upgrade", (_request, socket) => {
        // errorMonitor sees the error without handling it, which would hide the crash.
        socket.on(errorMonitor, (error: Error) => {
          errors.push(error);
        });
        socket.once("close", () => {
          resolve();
        });
        peer.resetAndDestroy();
        // Without it, the refusal is sometimes written before the reset arrives, and nothing fails.
        block(RESET_DELIVERY_MS);
      });
    });
    await serverSocketClosed;
    expect(errors).toHaveLength(1);
    const result = await exchange(running.url, "token-demo", helloOf());
    expect(result.welcome).toMatchObject({ type: "welcome" });
  });

  it("survives a peer without token that resets the connection once refused", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const serverSocketClosed = new Promise<void>((resolve) => {
      running?.agents.server.on("upgrade", (_request, socket) => {
        // Not events.once(), which would listen to "error" itself and hide the crash.
        socket.once("close", () => {
          resolve();
        });
      });
    });
    const peer = connect(Number(new URL(running.url).port), "127.0.0.1", () => {
      peer.write(UPGRADE_WITHOUT_TOKEN);
    });
    peer.once("data", () => {
      peer.resetAndDestroy();
    });
    await serverSocketClosed;
    const result = await exchange(running.url, "token-demo", helloOf());
    expect(result.welcome).toMatchObject({ type: "welcome" });
  });

  it("survives a frame over the limit: logs its code, closes, and keeps the turns", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    const listener = spyListener();
    running.turns.start("demo", turnStartOf(), listener);
    const closed = new Promise((resolve) => {
      agent.once("close", resolve);
    });
    agent.send("x".repeat(ONE_MEBIBYTE + 1));
    expect(await closed).toBe(1009);
    await vi.waitFor(() => {
      expect(running?.registry.find("demo")).toBeUndefined();
    });
    expect(listener.onLost).not.toHaveBeenCalled();
    running.turns.onModuleDestroy();
    const lines = output.mock.calls.map(([line]) => String(line));
    expect(lines.join()).toContain('"code":"WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"');
  });

  it("ignores a hello that follows a rejected one on the closing socket", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    await connectAgent(running.url, "token-demo", helloOf(), true);
    const live = running.registry.find("demo");
    const listener = spyListener();
    running.turns.start("demo", turnStartOf(), listener);
    const second = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    second.on("open", () => {
      const otherInstance = helloOf({ instanceId: "9b2f1c3e-1111-4a2b-8c3d-123456789abc" });
      second.send(JSON.stringify(otherInstance));
      second.send(JSON.stringify(helloOf()));
    });
    const code = await new Promise((resolve) => {
      second.once("close", resolve);
    });
    expect(code).toBe(CloseCode.alreadyConnected);
    expect(running.registry.find("demo")).toBe(live);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("ignores a hello that arrives once the wait for it is over", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    await connectAgent(running.url, "token-demo", helloOf(), true);
    const live = running.registry.find("demo");
    const listener = spyListener();
    running.turns.start("demo", turnStartOf(), listener);
    // Only the timeouts are faked, so that the hello's one passes at once.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const late = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    await new Promise((resolve) => {
      late.once("open", resolve);
    });
    // Paused, the client does not answer the closing frame before it sends its hello.
    late.pause();
    vi.advanceTimersByTime(HELLO_TIMEOUT_MS);
    vi.useRealTimers();
    const closed = new Promise((resolve) => {
      late.once("close", resolve);
    });
    late.send(JSON.stringify(helloOf()));
    late.resume();
    await closed;
    expect(running.registry.find("demo")).toBe(live);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("closes in time although an agent never answers the closing handshake", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const silent = await connectAgent(running.url, "token-demo", helloOf(), true);
    silent.pause();
    const startedAt = Date.now();
    await running.agents.close();
    running = undefined;
    expect(Date.now() - startedAt).toBeLessThan(FORCED_EXIT_DELAY_MS / 2);
    silent.terminate();
  });

  it("sends the configuration at the connection and when it changes, never with a turn", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { service, source } = configurationUnderTest("{ demo: { profile: base, skills: [s] } }", {
      "s/SKILL.md": skillDocument("s"),
    });
    await service.check();
    running = await startAgentServer(service);
    const agent = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    const messages = collectMessages(agent);
    agent.once("open", () => {
      agent.send(JSON.stringify(helloOf()));
    });
    await vi.waitFor(() => {
      expect(messages).toHaveLength(2);
    });
    const { configuration } = readyConfiguration(service);
    running.turns.start("demo", { ...turnStartOf(), configuration }, spyListener());
    await vi.waitFor(() => {
      expect(messages).toHaveLength(3);
    });
    source.commit = NEXT_COMMIT;
    source.files["s/SKILL.md"] = skillDocument("s", "Changed");
    await service.check();
    await vi.waitFor(() => {
      expect(messages).toHaveLength(4);
    });

    const first = ConfigurationMessageSchema.parse(messages[1]);
    const turn = TurnStartSchema.parse(messages[2]);
    const changed = ConfigurationMessageSchema.parse(messages[3]);
    expect(WelcomeSchema.safeParse(messages[0]).success).toBe(true);
    expect(contentsOf(first)).toEqual([skillDocument("s")]);
    expect(turn.configurationId).toBe(first.id);
    expect(contentsOf(changed)).toEqual([skillDocument("s", "Changed")]);
  });

  it("gives an agent of the previous version its configurations and its turns", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    await service.check();
    running = await startAgentServer(service);
    const agent = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    const messages = collectMessages(agent);
    agent.once("open", () => {
      agent.send(JSON.stringify(helloOf({ protocolVersion: PROTOCOL_VERSION - 1 })));
    });
    await vi.waitFor(() => {
      expect(messages).toHaveLength(2);
    });
    source.commit = NEXT_COMMIT;
    source.files["base/SOUL.md"] = "Changed";
    expect(await service.check()).toBe("new_version");
    running.turns.start("demo", turnStartOf(), spyListener());
    await roundTrip(agent);
    running.turns.onModuleDestroy();

    expect(messages).toMatchObject([
      { type: "welcome", protocolVersion: PROTOCOL_VERSION, turns: [] },
      { type: "configuration" },
      { type: "configuration" },
      { type: "turn_start" },
    ]);
    const contract = readCoreMessageContract(PROTOCOL_VERSION - 1);
    expect(messages.map((message) => contract.safeParse(message).error)).toEqual(
      messages.map(() => undefined),
    );
    expect(running.registry.list()).toMatchObject([{ state: "online", needsUpdate: false }]);
    expect(running.turns.refusal("demo")).toBeUndefined();
  });

  it("gives each turn its own model, and sends once the configuration that they share", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { service } = configurationUnderTest("{ demo: { profile: base } }");
    await service.check();
    running = await startAgentServer(service);
    const conversations = new ConversationsService(
      new InMemoryConversationStore(),
      running.turns,
      new EventStream(),
    );
    const agent = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    const messages = collectMessages(agent);
    agent.once("open", () => {
      agent.send(JSON.stringify(helloOf({ provider: "claude-code", model: DEFAULT_MODEL })));
    });
    await vi.waitFor(() => {
      expect(messages).toHaveLength(2);
    });
    await conversations.create("demo", "One", "claude-haiku-5-5");
    await conversations.create("demo", "Two", "claude-sonnet-5-6");
    await conversations.create("demo", "Three");
    await vi.waitFor(() => {
      expect(messages).toHaveLength(5);
    });
    conversations.close();

    const { id, settings } = ConfigurationMessageSchema.parse(messages[1]);
    const turns = messages.slice(2).map((message) => TurnStartSchema.parse(message));
    expect(settings).toEqual(SETTINGS);
    expect(turns.map((turn) => turn.configurationId)).toEqual([id, id, id]);
    const models = Object.fromEntries(turns.map((turn) => [turn.text, turn.model]));
    expect(models).toEqual({
      One: "claude-haiku-5-5",
      Two: "claude-sonnet-5-6",
      Three: undefined,
    });
  });

  it("fails a waiting message with the words of an agent no longer ready, then gives the next one", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const store = new InMemoryConversationStore();
    const conversations = new ConversationsService(store, running.turns, new EventStream());
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);
    const messages = collectMessages(agent);

    /** Waits for the turn at this position, from 0, and gives its text and its identifier. */
    async function turnAt(index: number): Promise<{ text: string; turnId: string }> {
      const given = await vi.waitFor(() => {
        const turns = messages.filter((message) => TurnStartSchema.safeParse(message).success);
        expect(turns).toHaveLength(index + 1);
        return turns[index];
      });
      return TurnStartSchema.parse(given);
    }

    const { id } = await conversations.create("demo", "One");
    await conversations.addTurn(id, "Two");
    await conversations.addTurn(id, "Three");
    const first = await turnAt(0);
    agent.send(JSON.stringify({ type: "agent_update", missing: ["HOME"] }));
    const completed = { kind: "completed" };
    agent.send(
      JSON.stringify({ type: "turn_event", turnId: first.turnId, sequence: 1, event: completed }),
    );
    const second = await turnAt(1);
    const message = "The agent is not ready, to correct: HOME.";
    const failed = { kind: "failed", message };
    agent.send(
      JSON.stringify({ type: "turn_event", turnId: second.turnId, sequence: 1, event: failed }),
    );
    const third = await turnAt(2);
    conversations.close();

    expect([first.text, second.text, third.text]).toEqual(["One", "Two", "Three"]);
    const failures = store.storedEvents(id).filter((event) => event.kind === "turn_failed");
    expect(failures).toMatchObject([{ turnId: second.turnId, message }]);
    expect(running.turns.refusal("demo")?.code).toBe("agent_not_ready");
  });

  it("sends no content that the agent kept on its disk", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { service } = configurationUnderTest("{ demo: { profile: base, skills: [s] } }", {
      "s/SKILL.md": skillDocument("s"),
    });
    await service.check();
    running = await startAgentServer(service);
    const { message } = new ConfigurationSender([]).prepare(
      readyConfiguration(service).configuration,
    );
    const knownContents = message?.files.map((file) => file.digest) ?? [];
    const agent = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
    const messages = collectMessages(agent);
    agent.once("open", () => {
      agent.send(JSON.stringify(helloOf({ knownContents })));
    });

    await vi.waitFor(() => {
      expect(messages).toHaveLength(2);
    });
    expect(contentsOf(ConfigurationMessageSchema.parse(messages[1]))).toEqual([undefined]);
  });

  it("stores the quotas that an agent gives, and stays connected when they cannot be", async () => {
    running = await startAgentServer();
    const { quotaStore } = running;
    const ws = await connectAgent(running.url, "token-demo", helloOf({ provider: "codex" }), true);
    const update = (usedPercent: number): string =>
      JSON.stringify({
        type: "quota_update",
        account: "a".repeat(64),
        windows: [{ minutes: 300, usedPercent }],
      });
    quotaStore.isFailing = true;
    ws.send(update(42));
    await roundTrip(ws);
    quotaStore.isFailing = false;
    ws.send(update(43));
    await roundTrip(ws);

    expect(quotaStore.quotas).toMatchObject([
      { agent: "demo", provider: "codex", usedPercent: 43 },
    ]);
    expect(running.registry.list()).toMatchObject([{ name: "demo", state: "online" }]);
  });

  it("gives an agent the files of its conversations, over HTTP", async () => {
    running = await startAgentServer();
    const attachment = turnAttachment();
    await running.attachments.create(attachment, Buffer.from("content"));
    running.attachments.attach([attachment.id], turnStartOf().conversationId, "demo");
    const url = `${httpUrl(running)}/attachments/${attachment.id}`;
    const response = await fetch(url, { headers: DEMO_HEADERS });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("7");
    expect(await response.text()).toBe("content");
  });

  it("answers 404 for a file that was never sent, or of another agent", async () => {
    running = await startAgentServer();
    const unsent = turnAttachment();
    const other = turnAttachment();
    await running.attachments.create(unsent, Buffer.from("content"));
    await running.attachments.create(other, Buffer.from("content"));
    running.attachments.attach([other.id], turnStartOf().conversationId, "other");
    for (const { id } of [unsent, other, turnAttachment()]) {
      const url = `${httpUrl(running)}/attachments/${id}`;
      const response = await fetch(url, { headers: DEMO_HEADERS });
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("");
    }
  });

  it("answers 401 for a file without a valid token, and says so in the logs", async () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const url = `${httpUrl(running)}/attachments/${turnAttachment().id}`;
    expect((await fetch(url)).status).toBe(401);
    const wrong = { authorization: "Bearer token-wrong" };
    expect((await fetch(url, { headers: wrong })).status).toBe(401);
    expect(String(logged.mock.calls[0]?.[0])).toContain("agent rejected");
    expect(JSON.stringify(logged.mock.calls)).not.toContain("token-wrong");
  });

  it("answers 503 for a file while the store is unavailable, so that the agent tries again", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    running.attachments.isFailing = true;
    const url = `${httpUrl(running)}/attachments/${turnAttachment().id}`;
    expect((await fetch(url, { headers: DEMO_HEADERS })).status).toBe(503);
  });

  it.each([
    ["GET", "/"],
    ["GET", "/attachments/"],
    ["GET", "/attachments/not-a-uuid"],
    ["GET", "/attachments/../attachments/7c9e6679-7425-40de-944b-e07fc1f90ae7"],
    ["GET", "/attachments/7c9e6679-7425-40de-944b-e07fc1f90ae7?a=b"],
    ["DELETE", "/attachments/7c9e6679-7425-40de-944b-e07fc1f90ae7"],
  ])("answers 426 to %s %s, as to any other plain request", async (method, path) => {
    running = await startAgentServer();
    const { port } = new URL(running.url);
    // Not fetch(), which would resolve the ".." itself.
    const status = await new Promise((resolve) => {
      request({ port, path, method, headers: DEMO_HEADERS }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).end();
    });
    expect(status).toBe(426);
  });

  it("cuts a download in progress when it closes", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    running = await startAgentServer();
    const reading = Promise.withResolvers<undefined>();
    running.attachments.onRead = (): Promise<void> => {
      reading.resolve(undefined);
      return new Promise(() => {});
    };
    const url = `${httpUrl(running)}/attachments/${turnAttachment().id}`;
    const download = expect(fetch(url, { headers: DEMO_HEADERS })).rejects.toThrow();
    await reading.promise;
    await running.agents.close();
    await download;
  });

  it("has an agent that comes back delete what it still has, until it confirms", async () => {
    running = await startAgentServer();
    const { conversationStore } = running;
    const { id } = newConversation();
    await conversationStore.create({ ...newConversation(), id, agent: "demo" });
    await conversationStore.delete(id);
    const answers = ["failed", "done"];
    for (const result of answers) {
      const ws = new WebSocket(running.url, { headers: { authorization: "Bearer token-demo" } });
      // From the start: this message may come right after the welcome.
      const messages = collectMessages(ws);
      ws.once("open", () => {
        ws.send(JSON.stringify(helloOf()));
      });
      await vi.waitFor(() => {
        expect(messages).toContainEqual({ type: "conversation_delete", conversationId: id });
      });
      ws.send(JSON.stringify({ type: "conversation_deleted", conversationId: id, result }));
      await roundTrip(ws);
      expect(await conversationStore.pendingDeletions()).toHaveLength(result === "done" ? 0 : 1);
      ws.terminate();
      await vi.waitFor(() => {
        expect(running?.registry.find("demo")).toBeUndefined();
      });
    }
  });
});
