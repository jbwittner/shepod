import { afterEach, describe, expect, it, vi } from "vitest";

import type { CoreConnectionOptions } from "../../../src/core-connection/connection.ts";
import {
  connectionTo,
  type FakeCore,
  spyOnLogs,
  startFakeCore,
  turnStart,
  WELCOME_TEXT,
} from "../../helpers.ts";

let core: FakeCore | undefined;

afterEach(async () => {
  await core?.close();
  core = undefined;
  vi.restoreAllMocks();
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
    const onMessage = vi.fn<CoreConnectionOptions["onMessage"]>();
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

  it("reports no error either when the connection was still opening", async () => {
    const lines = spyOnLogs();
    core = await startFakeCore({ kind: "stuck" });
    const connection = connectionTo(core.url);
    connection.start();
    expect(connection.state.state).toBe("connecting");
    connection.stop();
    await vi.waitFor(() => {
      expect(connection.state.state).toBe("disconnected");
    });
    expect(connection.state.lastError).toBeUndefined();
    expect(lines()).toEqual([]);
  });
});
