import type { TurnStart, TurnStop } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  connectionTo,
  type FakeCore,
  startFakeCore,
  turnStart,
  WELCOME_TEXT,
} from "../../helpers.ts";

let core: FakeCore | undefined;

afterEach(async () => {
  await core?.close();
  core = undefined;
});

describe("CoreConnection.stop", () => {
  it("closes the connection without reporting an error", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("connected");
    });
    connection.stop();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("disconnected");
    });
    expect(connection.state.lastError).toBeUndefined();
  });

  it("tells at once, and only once, that a welcomed connection is lost", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const onLost = vi.fn<() => void>();
    const connection = connectionTo(core.url, { onLost });
    connection.start();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("connected");
    });
    connection.stop();
    expect(onLost).toHaveBeenCalledTimes(1);
    connection.stop();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("disconnected");
    });
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("does not tell that a connection never opened is lost", () => {
    const onLost = vi.fn<() => void>();
    connectionTo("ws://127.0.0.1:9", { onLost }).stop();
    expect(onLost).not.toHaveBeenCalled();
  });

  it("ignores a turn that arrives while the connection closes", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const onMessage = vi.fn<(message: TurnStart | TurnStop) => void>();
    const connection = connectionTo(core.url, { onMessage });
    connection.start();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("connected");
    });
    core.send(JSON.stringify(turnStart()));
    connection.stop();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("disconnected");
    });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it("ignores a welcome that arrives while the connection closes", async () => {
    core = await startFakeCore({ kind: "silent" });
    const onLost = vi.fn<() => void>();
    const connection = connectionTo(core.url, { onLost });
    connection.start();
    await vi.waitFor(() => {
      expect(core?.received).toHaveLength(1);
    });
    core.send(WELCOME_TEXT);
    connection.stop();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("disconnected");
    });
    expect(onLost).not.toHaveBeenCalled();
  });
});
