import type { Hello } from "@jbwittner/shepod-common";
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

describe("CoreConnection.announceMissing", () => {
  it("sends a change once, and nothing while it is what the hello said", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const hello = { ...DEMO_HELLO, missing: ["HOME"] };
    connection = connectionTo(core.url, { hello: () => hello });
    connection.start();
    await untilConnected();
    connection.announceMissing(["HOME"]);
    connection.announceMissing([]);
    connection.announceMissing([]);
    connection.announceMissing(["TOKEN"]);
    await untilReceived(3);

    expect(core.received).toEqual([hello, updateOf(), updateOf("TOKEN")]);
  });

  it("sends nothing before the welcome: the next call tells what changed since the hello", async () => {
    core = await startFakeCore({ kind: "silent" });
    connection = connectionTo(core.url);
    connection.announceMissing(["HOME"]);
    connection.start();
    await untilReceived(1);
    connection.announceMissing(["HOME"]);
    core.send(WELCOME_TEXT);
    await untilConnected();
    expect(core.received).toEqual([DEMO_HELLO]);

    connection.announceMissing(["HOME"]);
    await untilReceived(2);
    expect(core.received[1]).toEqual(updateOf("HOME"));
  });

  it("compares with the new hello after a new connection, not with what the old one was told", async () => {
    core = await startFakeCore({ kind: "welcome" });
    let hello: Hello = { ...DEMO_HELLO, missing: [] };
    connection = connectionTo(core.url, { hello: () => hello });
    connection.start();
    await untilConnected();
    connection.announceMissing(["HOME"]);
    await untilReceived(2);
    hello = { ...DEMO_HELLO, missing: ["TOKEN"] };
    core.disconnect();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("disconnected");
    });
    connection.announceMissing([]);
    await untilConnected();
    connection.announceMissing(["TOKEN"]);
    connection.announceMissing(["HOME"]);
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
    connection.announceMissing([item]);
    connection.announceMissing([item, "TOKEN"]);
    await untilReceived(2);

    expect(core.received[1]).toEqual(updateOf(item.slice(0, 128), "TOKEN"));
  });
});
