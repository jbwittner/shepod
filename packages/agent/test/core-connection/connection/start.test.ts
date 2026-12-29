import {
  type ChangesAnswer,
  type ChangesRequest,
  CloseCode,
  type ConversationDelete,
  type ConversationDeleted,
  HEARTBEAT_INTERVAL_MS,
  type LossAnswer,
  type LossRequest,
  PROTOCOL_VERSION,
  type TurnAck,
  type TurnEvent,
  type TurnStop,
} from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  CoreConnection,
  CoreConnectionOptions,
} from "../../../src/core-connection/connection.ts";
import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../../src/profile/profile-store.ts";
import {
  configurationMessage,
  connectionTo,
  DEMO_HELLO,
  digestOf,
  type FakeCore,
  questionAnswer,
  startFakeCore,
  temporaryHome,
  turnStart,
  WELCOME_TEXT,
} from "../../helpers.ts";

let core: FakeCore | undefined;
let connection: CoreConnection | undefined;

const TURN_STOP: TurnStop = { type: "turn_stop", turnId: turnStart().turnId };

const CHANGES_REQUEST: ChangesRequest = {
  type: "changes_request",
  requestId: "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c000a",
  conversationId: turnStart().conversationId,
};

const CHANGES_ANSWER: ChangesAnswer = {
  type: "changes_answer",
  requestId: CHANGES_REQUEST.requestId,
  result: { kind: "failed", reason: "no_git" },
};

afterEach(async () => {
  connection?.stop();
  await core?.close();
  core = undefined;
  connection = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Fakes the timers of the connection, once it is welcomed: the sockets stay real. */
async function connectWithFakeTimers(url: string): Promise<CoreConnection> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const welcomed = connectionTo(url);
  connection = welcomed;
  welcomed.start();
  await vi.waitFor(() => {
    expect(welcomed.state.state).toBe("connected");
  });
  return welcomed;
}

/** Has the core close a welcomed connection after this time, then gives the delay before the next one. */
async function delayAfter(durationMs: number, welcomed: CoreConnection): Promise<number> {
  await vi.waitFor(() => {
    expect(welcomed.state.state).toBe("connected");
  });
  await vi.advanceTimersByTimeAsync(durationMs);
  core?.disconnect();
  await vi.waitFor(() => {
    expect(welcomed.state.state).toBe("disconnected");
  });
  const closedAt = Date.parse(welcomed.state.since);
  while (welcomed.state.state === "disconnected") {
    await vi.advanceTimersByTimeAsync(100);
  }
  return Date.parse(welcomed.state.since) - closedAt;
}

describe("CoreConnection.start", () => {
  it("is connected once the core welcomes the hello", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    expect(connection.state.lastError).toBeUndefined();
  });

  it("reports a rejected token when the core answers 401", async () => {
    core = await startFakeCore({ kind: "unauthorized" });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state).toMatchObject({
        state: "disconnected",
        lastError: "core token rejected",
      });
    });
  });

  it("reports the reason the core gives when it rejects the hello", async () => {
    const reason = "this agent is already connected from another instance";
    core = await startFakeCore({ kind: "close", code: CloseCode.alreadyConnected, reason });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state).toMatchObject({ state: "disconnected", lastError: reason });
    });
  });

  it("reports a missing token without trying to connect", () => {
    const url = "ws://127.0.0.1:9";
    connection = connectionTo(url, { readToken: () => undefined });
    connection.start();
    expect(connection.state).toMatchObject({
      state: "disconnected",
      lastError: "SHEPOD_CORE_TOKEN is missing",
    });
  });

  it("reports a wrong address without trying to connect, and without throwing", () => {
    connection = connectionTo(undefined);
    connection.start();
    expect(connection.state).toMatchObject({
      state: "disconnected",
      lastError: "SHEPOD_CORE_URL is wrong",
    });
  });

  it("gives the turns to start and to stop, once welcomed", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
    connection = connectionTo(core.url, { onMessage });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    core.send(JSON.stringify(turnStart()));
    core.send(JSON.stringify(TURN_STOP));
    await vi.waitFor(() => {
      expect(onMessage.mock.calls).toEqual([[turnStart()], [TURN_STOP]]);
    });
  });

  it("gives the reply to a question, once welcomed", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
    connection = connectionTo(core.url, { onMessage });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    const answer = questionAnswer(turnStart(), "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c0e");
    core.send(JSON.stringify(answer));
    await vi.waitFor(() => {
      expect(onMessage.mock.calls).toEqual([[answer]]);
    });
  });

  it("ignores a turn given before the welcome", async () => {
    core = await startFakeCore({ kind: "silent" });
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
    connection = connectionTo(core.url, { onMessage });
    connection.start();
    await vi.waitFor(() => {
      expect(core?.received).toHaveLength(1);
    });
    core.send(JSON.stringify(turnStart()));
    core.send(WELCOME_TEXT);
    core.send(JSON.stringify(TURN_STOP));
    await vi.waitFor(() => {
      expect(onMessage).toHaveBeenCalled();
    });
    expect(onMessage.mock.calls).toEqual([[TURN_STOP]]);
  });

  it("ignores an invalid message and logs it without its content", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
    connection = connectionTo(core.url, { onMessage });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    core.send(JSON.stringify(turnStart({ conversationId: "../secret-path", text: "secret-text" })));
    core.send("secret-text, not JSON");
    core.send(JSON.stringify(TURN_STOP));
    await vi.waitFor(() => {
      expect(onMessage.mock.calls).toEqual([[TURN_STOP]]);
    });
    const lines = output.mock.calls.map((call) => String(call[0]));
    expect(lines.filter((line) => line.includes("invalid message"))).toHaveLength(2);
    expect(lines.join("\n")).not.toContain("secret");
  });

  it("tells once that a welcomed connection is lost, when it is already disconnected", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const statesWhenLost: (string | undefined)[] = [];
    connection = connectionTo(core.url, {
      onLost: () => {
        statesWhenLost.push(connection?.state.state);
      },
    });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    core.disconnect();
    await vi.waitFor(() => {
      expect(statesWhenLost).toEqual(["disconnected"]);
    });
    connection.stop();
    expect(statesWhenLost).toHaveLength(1);
  });

  it("names the turns it holds in each hello, and gives the core's list back", async () => {
    core = await startFakeCore({ kind: "silent" });
    const { turnId } = turnStart();
    const onWelcome = vi.fn<CoreConnectionOptions["onWelcome"]>(() => true);
    connection = connectionTo(core.url, { turns: () => [turnId], onWelcome });
    connection.start();
    await vi.waitFor(() => {
      expect(core?.received).toEqual([{ ...DEMO_HELLO, turns: [turnId] }]);
    });
    const turns = [{ turnId, sequence: 4 }];
    core.send(JSON.stringify({ type: "welcome", protocolVersion: PROTOCOL_VERSION, turns }));
    await vi.waitFor(() => {
      expect(onWelcome.mock.calls).toEqual([[turns]]);
    });
  });

  it("sends the events that are given back during the welcome", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const event: TurnEvent = {
      type: "turn_event",
      turnId: turnStart().turnId,
      sequence: 3,
      event: { kind: "completed" },
    };
    const tested = connectionTo(core.url, { onWelcome: () => tested.send(event) });
    connection = tested;
    tested.start();
    await vi.waitFor(() => {
      expect(core?.received).toEqual([DEMO_HELLO, event]);
    });
  });

  it("connects again when the core goes on with a turn that the agent does not hold", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "welcome" });
    const answers = [false, true];
    connection = connectionTo(core.url, { onWelcome: () => answers.shift() ?? true });
    connection.start();
    await vi.waitFor(
      () => {
        expect(core?.received).toHaveLength(2);
        expect(connection?.state.state).toBe("connected");
      },
      { timeout: 3_000 },
    );
  });

  it("passes the acknowledgements on", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
    connection = connectionTo(core.url, { onMessage });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    const ack: TurnAck = { type: "turn_ack", turnId: turnStart().turnId, sequence: 2 };
    core.send(JSON.stringify(ack));
    await vi.waitFor(() => {
      expect(onMessage.mock.calls).toEqual([[ack]]);
    });
  });

  it("does not tell that a connection never welcomed is lost", async () => {
    core = await startFakeCore({ kind: "close", code: CloseCode.invalidHello, reason: "no" });
    const onLost = vi.fn<() => void>();
    connection = connectionTo(core.url, { onLost });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.lastError).toBe("no");
    });
    expect(onLost).not.toHaveBeenCalled();
  });

  it("builds its hello again for each connection: what was missing may no longer be", async () => {
    core = await startFakeCore({ kind: "welcome" });
    let missing = ["writable home /data"];
    connection = connectionTo(core.url, { hello: () => ({ ...DEMO_HELLO, missing }) });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    missing = [];
    core.disconnect();
    await vi.waitFor(
      () => {
        expect(core?.received).toHaveLength(2);
      },
      { timeout: 3_000 },
    );
    expect(core.received).toEqual([
      { ...DEMO_HELLO, missing: ["writable home /data"] },
      { ...DEMO_HELLO, missing: [] },
    ]);
  });

  it("installs the configuration it receives, and tells the core what it holds", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
    const profiles = new ProfileStore(temporaryHome(), subagentFiles, "claude-code");
    connection = connectionTo(core.url, { onMessage, profiles });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    const configuration = configurationMessage({ java: "Java" });
    const turn = turnStart({ configurationId: configuration.id });
    core.send(JSON.stringify(configuration));
    core.send(JSON.stringify(turn));
    await vi.waitFor(() => {
      expect(onMessage.mock.calls).toEqual([[turn]]);
    });
    expect(profiles.has(configuration.id)).toBe(true);
    core.disconnect();
    await vi.waitFor(
      () => {
        expect(core?.received).toHaveLength(2);
      },
      { timeout: 3_000 },
    );

    expect(core.received).toEqual([
      DEMO_HELLO,
      { ...DEMO_HELLO, knownContents: [digestOf("Java")] },
    ]);
  });

  it.each([
    ["a content", JSON.stringify(configurationMessage({ java: "Java" }, ["java"]))],
    ["the configuration of a turn", JSON.stringify(turnStart({ configurationId: digestOf("x") }))],
  ])("closes the connection when it lacks %s: its next hello tells the core", async (_, text) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
    const onLost = vi.fn<() => void>();
    connection = connectionTo(core.url, { onMessage, onLost });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    core.send(text);
    await vi.waitFor(() => {
      expect(onLost).toHaveBeenCalledTimes(1);
    });

    expect(onMessage).not.toHaveBeenCalled();
    expect(connection.state.lastError).toContain("the core did not send");
  });

  it("closes the connection of a core that pings no more, then connects again", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "welcome" });
    const welcomed = await connectWithFakeTimers(core.url);
    // The poll of the welcome above moved the time a little: one second is left aside.
    await vi.advanceTimersByTimeAsync(2.5 * HEARTBEAT_INTERVAL_MS - 1_000);
    expect(welcomed.state.state).toBe("connected");
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => {
      expect(welcomed.state).toMatchObject({
        state: "disconnected",
        lastError: "the core no longer answers",
      });
    });
    await vi.waitFor(() => {
      expect(welcomed.state.state).toBe("connected");
    });
    expect(core.received).toHaveLength(2);
  });

  it("stays connected as long as the core pings, even if one ping is late", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const welcomed = await connectWithFakeTimers(core.url);
    for (let count = 0; count < 4; count += 1) {
      await vi.advanceTimersByTimeAsync(2 * HEARTBEAT_INTERVAL_MS);
      await core.ping();
    }
    expect(welcomed.state.state).toBe("connected");
    expect(core.received).toHaveLength(1);
  });

  it("gives up a handshake that never ends", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "stuck" });
    connection = connectionTo(core.url, { handshakeTimeoutMs: 50 });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state).toMatchObject({
        state: "disconnected",
        lastError: "core unreachable: Opening handshake has timed out",
      });
    });
  });

  it("closes the connection even when the reason is longer than a WebSocket accepts", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "welcome" });
    const profiles = new ProfileStore(temporaryHome(), subagentFiles, "claude-code");
    vi.spyOn(profiles, "install").mockImplementation(() => {
      throw new Error("é".repeat(200));
    });
    const welcomed = connectionTo(core.url, { profiles });
    connection = welcomed;
    welcomed.start();
    await vi.waitFor(() => {
      expect(welcomed.state.state).toBe("connected");
    });
    core.send(JSON.stringify(configurationMessage({ java: "Java" })));
    await vi.waitFor(() => {
      expect(welcomed.state.lastError).toContain("(code 4422: Error: éé");
    });
  });

  it("doubles the delay after each attempt in vain, up to 30 seconds", async () => {
    vi.useFakeTimers();
    const attempts: number[] = [];
    connection = connectionTo("ws://127.0.0.1:9", {
      readToken: () => {
        attempts.push(Date.now());
        return undefined;
      },
    });
    connection.start();
    await vi.advanceTimersByTimeAsync(100_000);
    const delays = attempts.slice(1).map((time, index) => time - (attempts[index] ?? 0));
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it("goes on doubling the delay when the core welcomes the agent, then closes at once", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "welcome" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    connection = connectionTo(core.url);
    connection.start();
    expect(await delayAfter(0, connection)).toBe(1_000);
    expect(await delayAfter(0, connection)).toBe(2_000);
    expect(await delayAfter(0, connection)).toBe(4_000);
  });

  it("starts again from one second once a connection has lasted", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "welcome" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    connection = connectionTo(core.url);
    connection.start();
    expect(await delayAfter(0, connection)).toBe(1_000);
    expect(await delayAfter(0, connection)).toBe(2_000);
    expect(await delayAfter(30_000, connection)).toBe(1_000);
  });

  it("answers what changed on the connection that asked, and tells the turns nothing of it", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const given = Promise.withResolvers<ChangesAnswer>();
    const onMessage = vi.fn();
    const answer = vi.fn(() => given.promise);
    connection = connectionTo(core.url, { onMessage, answer });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    core.send(JSON.stringify(CHANGES_REQUEST));
    await vi.waitFor(() => {
      expect(answer).toHaveBeenCalledExactlyOnceWith(CHANGES_REQUEST);
    });
    given.resolve(CHANGES_ANSWER);
    await vi.waitFor(() => {
      expect(core?.received.at(-1)).toEqual(CHANGES_ANSWER);
    });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it.each<[LossRequest | ConversationDelete, LossAnswer | ConversationDeleted]>([
    [
      { ...CHANGES_REQUEST, type: "loss_request" },
      { ...CHANGES_ANSWER, type: "loss_answer", result: { kind: "failed", reason: "no_git" } },
    ],
    [
      { type: "conversation_delete", conversationId: turnStart().conversationId },
      {
        type: "conversation_deleted",
        conversationId: turnStart().conversationId,
        result: "done",
      },
    ],
  ])("answers what else is asked about a folder (%#)", async (request, expected) => {
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn();
    const answer = vi.fn(() => Promise.resolve(expected));
    connection = connectionTo(core.url, { onMessage, answer });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    core.send(JSON.stringify(request));
    await vi.waitFor(() => {
      expect(core?.received.at(-1)).toEqual(expected);
    });
    expect(answer).toHaveBeenCalledExactlyOnceWith(request);
    expect(onMessage).not.toHaveBeenCalled();
  });

  it("drops the answer about the changes when the connection that asked is closed", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const given = Promise.withResolvers<ChangesAnswer>();
    const answer = vi.fn(() => given.promise);
    connection = connectionTo(core.url, { answer });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    core.send(JSON.stringify(CHANGES_REQUEST));
    await vi.waitFor(() => {
      expect(answer).toHaveBeenCalledOnce();
    });
    core.disconnect();
    // The next connection: its hello follows the first one.
    await vi.waitFor(
      () => {
        expect(core?.received).toHaveLength(2);
        expect(connection?.state.state).toBe("connected");
      },
      { timeout: 5_000 },
    );
    given.resolve(CHANGES_ANSWER);
    await given.promise;
    await core.ping();
    expect(core.received).toHaveLength(2);
  });
});
