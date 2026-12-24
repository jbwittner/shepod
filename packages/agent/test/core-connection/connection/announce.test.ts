import type { AgentModel, Hello } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CoreConnection } from "../../../src/core-connection/connection.ts";
import { helloMessage } from "../../../src/core-connection/hello.ts";
import {
  connectionTo,
  DEMO_HELLO,
  type FakeCore,
  startFakeCore,
  WELCOME_TEXT,
} from "../../helpers.ts";

let core: FakeCore | undefined;
let connection: CoreConnection | undefined;

/** The agent_update that says this is missing. */
function updateOf(...missing: string[]): unknown {
  return { type: "agent_update", missing };
}

const SOL: AgentModel = { name: "gpt-6.1", efforts: ["low"] };
const TERRA: AgentModel = { name: "gpt-6.2", efforts: [] };

/** The agent_update that gives these models, when nothing is missing. */
function modelsOf(...models: AgentModel[]): unknown {
  return { type: "agent_update", missing: [], models };
}

/** Waits until the connection of the test has noticed that it closed. */
async function untilDisconnected(): Promise<void> {
  await vi.waitFor(() => {
    expect(connection?.state.state).toBe("disconnected");
  });
}

/** Cuts the connection of the test, as a core that restarts, and waits for the next welcome. */
async function reconnect(): Promise<void> {
  core?.disconnect();
  await untilDisconnected();
  await untilConnected();
}

/** Waits until the core has welcomed the connection of the test. */
async function untilConnected(): Promise<void> {
  await vi.waitFor(
    () => {
      expect(connection?.state.state).toBe("connected");
    },
    { timeout: 3_000 },
  );
}

/** Waits until the fake core has received this many messages, the hellos included. */
async function untilReceived(count: number): Promise<void> {
  await vi.waitFor(() => {
    expect(core?.received).toHaveLength(count);
  });
}

afterEach(async () => {
  connection?.stop();
  await core?.close();
  core = undefined;
  connection = undefined;
});

describe("CoreConnection.announce", () => {
  it("sends a change once, and nothing while it is what the hello said", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const hello = { ...DEMO_HELLO, missing: ["HOME"] };
    connection = connectionTo(core.url, { hello: () => hello });
    connection.start();
    await untilConnected();
    connection.announce(["HOME"], undefined);
    connection.announce([], undefined);
    connection.announce([], undefined);
    connection.announce(["TOKEN"], undefined);
    await untilReceived(3);

    expect(core.received).toEqual([hello, updateOf(), updateOf("TOKEN")]);
  });

  it("sends nothing before the welcome: the next call tells what changed since the hello", async () => {
    core = await startFakeCore({ kind: "silent" });
    connection = connectionTo(core.url);
    connection.announce(["HOME"], undefined);
    connection.start();
    await untilReceived(1);
    connection.announce(["HOME"], undefined);
    core.send(WELCOME_TEXT);
    await untilConnected();
    expect(core.received).toEqual([DEMO_HELLO]);

    connection.announce(["HOME"], undefined);
    await untilReceived(2);
    expect(core.received[1]).toEqual(updateOf("HOME"));
  });

  it("compares with the new hello after a new connection, not with what the old one was told", async () => {
    core = await startFakeCore({ kind: "welcome" });
    let hello: Hello = { ...DEMO_HELLO, missing: [] };
    connection = connectionTo(core.url, { hello: () => hello });
    connection.start();
    await untilConnected();
    connection.announce(["HOME"], undefined);
    await untilReceived(2);
    hello = { ...DEMO_HELLO, missing: ["TOKEN"] };
    core.disconnect();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("disconnected");
    });
    connection.announce([], undefined);
    await untilConnected();
    connection.announce(["TOKEN"], undefined);
    connection.announce(["HOME"], undefined);
    await untilReceived(4);

    expect(core.received.slice(2)).toEqual([hello, updateOf("HOME")]);
  });

  it("cuts a long item as the hello does: it is neither a change nor refused by the core", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const item = `writable home /${"a".repeat(200)}`;
    const { agent, agentVersion, instanceId } = DEMO_HELLO;
    connection = connectionTo(core.url, {
      hello: () => helloMessage(agent, agentVersion, instanceId, [item], undefined, undefined),
    });
    connection.start();
    await untilConnected();
    connection.announce([item], undefined);
    connection.announce([item, "TOKEN"], undefined);
    await untilReceived(2);

    expect(core.received[1]).toEqual(updateOf(item.slice(0, 128), "TOKEN"));
  });

  it("sends the models after the welcome, once, then only when they change", async () => {
    core = await startFakeCore({ kind: "silent" });
    connection = connectionTo(core.url);
    connection.start();
    await untilReceived(1);
    connection.announce([], [SOL]);
    core.send(WELCOME_TEXT);
    await untilReceived(2);
    connection.announce([], [{ ...SOL }]);
    connection.announce([], [SOL, TERRA]);
    connection.announce(["HOME"], [SOL, TERRA]);
    await untilReceived(4);

    expect(core.received.slice(1)).toEqual([modelsOf(SOL), modelsOf(SOL, TERRA), updateOf("HOME")]);
  });

  it("sends one update for what it misses and its models when both change", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await untilConnected();
    connection.announce(["HOME"], [SOL]);
    await untilReceived(2);

    expect(core.received[1]).toEqual({ type: "agent_update", missing: ["HOME"], models: [SOL] });
  });

  it("withdraws with an empty list, once, the models that are no longer known", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await untilConnected();
    connection.announce([], undefined);
    connection.announce([], [SOL]);
    connection.announce([], undefined);
    connection.announce([], undefined);
    connection.announce([], [SOL]);
    await untilReceived(4);

    expect(core.received.slice(1)).toEqual([modelsOf(SOL), modelsOf(), modelsOf(SOL)]);
  });

  it("sends the models again after each welcome, even unchanged", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await untilConnected();
    connection.announce([], [SOL]);
    await untilReceived(2);
    await reconnect();
    await untilReceived(4);

    expect(core.received.slice(2)).toEqual([DEMO_HELLO, modelsOf(SOL)]);
  });

  it("sends no unknown list after a welcome, once the former one was withdrawn", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await untilConnected();
    connection.announce([], [SOL]);
    connection.announce([], undefined);
    await untilReceived(3);
    await reconnect();
    connection.announce(["HOME"], undefined);
    await untilReceived(5);

    expect(core.received.slice(3)).toEqual([DEMO_HELLO, updateOf("HOME")]);
  });

  it("withdraws after the next welcome the models lost while disconnected", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await untilConnected();
    connection.announce([], [SOL]);
    await untilReceived(2);
    core.disconnect();
    await untilDisconnected();
    connection.announce([], undefined);
    await untilConnected();
    await untilReceived(4);

    expect(core.received.slice(2)).toEqual([DEMO_HELLO, modelsOf()]);
  });
});
