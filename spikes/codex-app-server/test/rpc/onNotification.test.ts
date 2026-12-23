import { describe, expect, it, vi } from "vitest";

import { connectFakeServer } from "../helpers.ts";

describe("AppServerClient.onNotification", () => {
  it("gives the method and the parameters", async () => {
    const server = connectFakeServer();
    const listener = vi.fn();
    server.client.onNotification(listener);

    await server.send({ method: "turn/started", params: { threadId: "thread-1" } });

    expect(listener.mock.calls).toEqual([["turn/started", { threadId: "thread-1" }]]);
  });

  it("stops once removed", async () => {
    const server = connectFakeServer();
    const removed = vi.fn();
    const kept = vi.fn();
    const remove = server.client.onNotification(removed);
    server.client.onNotification(kept);

    remove();
    await server.send({ method: "turn/started", params: {} });

    expect(removed).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledOnce();
  });
});
