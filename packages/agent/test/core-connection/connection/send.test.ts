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
    connection.send(textEvent("one"));
    connection.send(textEvent("two"));
    await vi.waitFor(() => {
      expect(core?.received).toEqual([DEMO_HELLO, textEvent("one"), textEvent("two")]);
    });
  });

  it("drops an event before the welcome", async () => {
    core = await startFakeCore({ kind: "silent" });
    connection = connectionTo(core.url);
    connection.send(textEvent("never connected"));
    connection.start();
    await vi.waitFor(() => {
      expect(core?.received).toHaveLength(1);
    });
    connection.send(textEvent("not welcomed"));
    core.send(WELCOME_TEXT);
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    connection.send(textEvent("welcomed"));
    await vi.waitFor(() => {
      expect(core?.received).toEqual([DEMO_HELLO, textEvent("welcomed")]);
    });
  });

  it("drops an event once the connection closes, without an error", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    connection.stop();
    connection.send(textEvent("closing"));
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("disconnected");
    });
    connection.send(textEvent("closed"));
    expect(core.received).toEqual([DEMO_HELLO]);
  });
});
