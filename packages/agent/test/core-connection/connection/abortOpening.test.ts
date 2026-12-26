import { afterEach, describe, expect, it, vi } from "vitest";

import type { CoreConnection } from "../../../src/core-connection/connection.ts";
import { connectionTo, type FakeCore, startFakeCore } from "../../helpers.ts";

let core: FakeCore | undefined;
let connection: CoreConnection | undefined;

afterEach(async () => {
  connection?.stop();
  await core?.close();
  core = undefined;
  connection = undefined;
  vi.restoreAllMocks();
});

describe("CoreConnection.abortOpening", () => {
  it("closes a connection that waits for its welcome, then says hello again", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    core = await startFakeCore({ kind: "silent" });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(core?.received).toHaveLength(1);
    });
    connection.abortOpening();
    await vi.waitFor(
      () => {
        expect(core?.received).toHaveLength(2);
      },
      { timeout: 3_000 },
    );
  });

  it("leaves a welcomed connection open", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = connectionTo(core.url);
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    connection.abortOpening();
    await core.ping();
    expect(connection.state.state).toBe("connected");
  });

  it("does nothing without a connection", () => {
    expect(() => {
      connectionTo(undefined).abortOpening();
    }).not.toThrow();
  });
});
