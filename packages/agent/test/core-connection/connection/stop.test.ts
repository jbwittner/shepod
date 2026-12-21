import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreConnection } from "../../../src/core-connection/connection.ts";
import { DEMO_HELLO, type FakeCore, startFakeCore } from "../../helpers.ts";

let core: FakeCore | undefined;

afterEach(async () => {
  await core?.close();
  core = undefined;
});

describe("CoreConnection.stop", () => {
  it("closes the connection without reporting an error", async () => {
    core = await startFakeCore({ kind: "welcome" });
    const connection = new CoreConnection({
      url: core.url,
      hello: DEMO_HELLO,
      readToken: () => "t",
    });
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
});
