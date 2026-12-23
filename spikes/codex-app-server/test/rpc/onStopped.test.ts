import { setImmediate } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import { connectFakeServer } from "../helpers.ts";

describe("AppServerClient.onStopped", () => {
  it("tells once that app-server's output ended", async () => {
    const server = connectFakeServer();
    const listener = vi.fn();
    server.client.onStopped(listener);

    server.output.end();
    await setImmediate();
    server.output.destroy();
    await setImmediate();

    expect(listener).toHaveBeenCalledOnce();
  });

  it("tells nothing once removed", async () => {
    const server = connectFakeServer();
    const listener = vi.fn();
    const remove = server.client.onStopped(listener);

    remove();
    server.output.end();
    await setImmediate();

    expect(listener).not.toHaveBeenCalled();
  });
});
