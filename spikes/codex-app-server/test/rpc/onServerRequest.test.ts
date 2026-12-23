import { describe, expect, it, vi } from "vitest";

import { connectFakeServer } from "../helpers.ts";

describe("AppServerClient.onServerRequest", () => {
  it("sends the answer with the server's id", async () => {
    const server = connectFakeServer();
    const answer = vi.fn(() => ({ success: true }));
    server.client.onServerRequest("item/tool/call", answer);

    await server.send({ id: "server-7", method: "item/tool/call", params: { tool: "show_file" } });

    expect(answer).toHaveBeenCalledWith({ tool: "show_file" });
    expect(server.readWritten()).toEqual([{ id: "server-7", result: { success: true } }]);
  });

  it("waits for an answer that takes time", async () => {
    const server = connectFakeServer();
    server.client.onServerRequest("item/tool/call", () => Promise.resolve("later"));

    await server.send({ id: 0, method: "item/tool/call", params: {} });

    expect(server.readWritten()).toEqual([{ id: 0, result: "later" }]);
  });

  it("does not take a request for the answer to its own request of the same id", async () => {
    const server = connectFakeServer();
    const models = server.client.request("model/list", {});
    server.client.onServerRequest("item/tool/call", () => "tool");

    await server.send({ id: 1, method: "item/tool/call", params: {} });
    await server.answer("model/list", "models");

    expect(await models).toBe("models");
  });

  it("sends an error when the answer throws", async () => {
    const server = connectFakeServer();
    server.client.onServerRequest("item/tool/call", () => {
      throw new Error("no such tool");
    });

    await server.send({ id: 7, method: "item/tool/call", params: {} });

    expect(server.readWritten()).toEqual([
      { id: 7, error: { code: -32603, message: "no such tool" } },
    ]);
  });

  it("keeps the last answer given for a method", async () => {
    const server = connectFakeServer();
    server.client.onServerRequest("item/tool/call", () => "first");
    server.client.onServerRequest("item/tool/call", () => "last");

    await server.send({ id: 7, method: "item/tool/call", params: {} });

    expect(server.readWritten()).toEqual([{ id: 7, result: "last" }]);
  });

  it("refuses an unexpected request with the code -32601", async () => {
    const server = connectFakeServer();

    await server.send({ id: 7, method: "attestation/generate", params: {} });

    expect(server.readWritten()).toEqual([
      { id: 7, error: { code: -32601, message: "Unexpected request: attestation/generate" } },
    ]);
  });
});
