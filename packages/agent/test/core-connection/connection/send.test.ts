import type { TurnEvent } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CoreConnection } from "../../../src/core-connection/connection.ts";
import {
  connectionTo,
  DEMO_HELLO,
  type FakeCore,
  startFakeCore,
  turnStart,
  WELCOME_TEXT,
} from "../../helpers.ts";

let core: FakeCore | undefined;
let connection: CoreConnection | undefined;

/** An event of the demo turn holding this text. */
function textEvent(text: string): TurnEvent {
  return {
    type: "turn_event",
    turnId: turnStart().turnId,
    sequence: 1,
    event: { kind: "text_delta", text },
  };
}

afterEach(async () => {
  connection?.stop();
  await core?.close();
  core = undefined;
  connection = undefined;
});

describe("CoreConnection.send", () => {
  it("sends the events to the core in order", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    expect(connection.send(textEvent("one"))).toBe(true);
    connection.send(textEvent("two"));
    await vi.waitFor(() => {
      expect(core?.received).toEqual([DEMO_HELLO, textEvent("one"), textEvent("two")]);
    });
  });

  it("sends the details of a command to a core of version 7, and not to one of version 6", async () => {
    const light: TurnEvent = {
      ...textEvent(""),
      event: { kind: "tool_finished", toolUseId: "t", isError: true },
    };
    const detailed: TurnEvent = {
      ...light,
      event: { kind: "tool_finished", toolUseId: "t", isError: true, details: { exitCode: 1 } },
    };
    for (const [protocolVersion, expected] of [
      [7, detailed],
      [6, light],
    ] as const) {
      core = await startFakeCore({ kind: "silent" });
      connection = connectionTo(core.url);
      connection.start();
      await vi.waitFor(() => {
        expect(core?.received).toHaveLength(1);
      });
      core.send(JSON.stringify({ type: "welcome", protocolVersion }));
      await vi.waitFor(() => {
        expect(connection?.state.state).toBe("connected");
      });
      connection.send(detailed);
      await vi.waitFor(() => {
        expect(core?.received).toStrictEqual([DEMO_HELLO, expected]);
      });
      connection.stop();
      await core.close();
    }
  });

  it("sends nothing before the welcome, and says so", async () => {
    core = await startFakeCore({ kind: "silent" });
    connection = connectionTo(core.url);
    expect(connection.send(textEvent("never connected"))).toBe(false);
    connection.start();
    await vi.waitFor(() => {
      expect(core?.received).toHaveLength(1);
    });
    expect(connection.send(textEvent("not welcomed"))).toBe(false);
    core.send(WELCOME_TEXT);
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    connection.send(textEvent("welcomed"));
    await vi.waitFor(() => {
      expect(core?.received).toEqual([DEMO_HELLO, textEvent("welcomed")]);
    });
  });

  it("sends nothing once the connection closes, without an error", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    connection.stop();
    expect(connection.send(textEvent("closing"))).toBe(false);
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("disconnected");
    });
    connection.send(textEvent("closed"));
    expect(core.received).toEqual([DEMO_HELLO]);
  });
});
