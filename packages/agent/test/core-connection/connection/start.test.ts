import { CloseCode } from "@jbwittner/shepod-agent-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreConnection } from "../../../src/core-connection/connection.ts";
import { DEMO_HELLO, type FakeCore, startFakeCore } from "../../helpers.ts";

let core: FakeCore | undefined;
let connection: CoreConnection | undefined;

afterEach(async () => {
  connection?.stop();
  await core?.close();
  core = undefined;
  connection = undefined;
});

describe("CoreConnection.start", () => {
  it("is connected once the core welcomes the hello", async () => {
    core = await startFakeCore({ kind: "welcome" });
    connection = new CoreConnection({ url: core.url, hello: DEMO_HELLO, readToken: () => "t" });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state.state).toBe("connected");
    });
    expect(connection.state.lastError).toBeUndefined();
  });

  it("reports a rejected token when the core answers 401", async () => {
    core = await startFakeCore({ kind: "unauthorized" });
    connection = new CoreConnection({ url: core.url, hello: DEMO_HELLO, readToken: () => "t" });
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
    connection = new CoreConnection({ url: core.url, hello: DEMO_HELLO, readToken: () => "t" });
    connection.start();
    await vi.waitFor(() => {
      expect(connection?.state).toMatchObject({ state: "disconnected", lastError: reason });
    });
  });

  it("reports a missing token without trying to connect", async () => {
    const url = "ws://127.0.0.1:9";
    connection = new CoreConnection({ url, hello: DEMO_HELLO, readToken: () => undefined });
    connection.start();
    expect(connection.state).toMatchObject({
      state: "disconnected",
      lastError: "core_token is missing",
    });
  });
});
