import { setImmediate } from "node:timers/promises";

import { afterEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "../../rpc.ts";
import { connectFakeServer } from "../helpers.ts";

describe("AppServerClient.request", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("matches the answers by id, even out of order", async () => {
    const server = connectFakeServer();
    const first = server.client.request("model/list", {});
    const second = server.client.request("account/read", {});

    await server.answer("account/read", "second");
    await server.answer("model/list", "first");

    expect(await first).toBe("first");
    expect(await second).toBe("second");
  });

  it("writes no jsonrpc field", async () => {
    const server = connectFakeServer();
    const answer = server.client.request("model/list", { limit: 1 });

    expect(server.readWritten()).toEqual([{ id: 1, method: "model/list", params: { limit: 1 } }]);
    await server.answer("model/list", null);
    expect(await answer).toBeNull();
  });

  it("reports each message sent and received", async () => {
    const server = connectFakeServer();
    const answer = server.client.request("model/list", {});
    await server.answer("model/list", "models");
    await answer;

    expect(server.entries).toEqual([
      { direction: "sent", message: { id: 1, method: "model/list", params: {} } },
      { direction: "received", message: { id: 1, result: "models" } },
    ]);
  });

  it("rejects with an RpcError that has the code and the method", async () => {
    const server = connectFakeServer();
    const answer = server.client.request("thread/resume", {});
    const rejection = expect(answer).rejects.toMatchObject({
      constructor: RpcError,
      message: "no such thread",
      code: -32600,
      method: "thread/resume",
    });

    await server.send({ id: 1, error: { code: -32600, message: "no such thread" } });

    await rejection;
  });

  it("rejects after its timeout, and ignores the late answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = connectFakeServer();
    const late = server.client.request("model/list", {}, 50);
    const rejection = expect(late).rejects.toThrow("no answer to model/list in 50 ms");
    vi.advanceTimersByTime(50);
    await rejection;

    await server.answer("model/list", "late");
    const next = server.client.request("account/read", {});
    await server.answer("account/read", "on time");

    expect(await next).toBe("on time");
  });

  it("reads a message cut in two chunks", async () => {
    const server = connectFakeServer();
    const answer = server.client.request("model/list", {});
    const bytes = Buffer.from('{"id":1,"result":"é"}\n');
    const middleOfTheAccent = bytes.indexOf("é") + 1;

    server.output.write(bytes.subarray(0, middleOfTheAccent));
    await setImmediate();
    server.output.write(bytes.subarray(middleOfTheAccent));

    expect(await answer).toBe("é");
  });

  it("reads a message that holds a raw line separator of Unicode", async () => {
    const server = connectFakeServer();
    const answer = server.client.request("model/list", {});

    await server.answer("model/list", "one\u2028two");

    expect(await answer).toBe("one\u2028two");
  });

  it("goes on after a line that is not JSON, which it reports", async () => {
    const server = connectFakeServer();
    const answer = server.client.request("model/list", {});

    server.output.write("not JSON\n");
    await server.answer("model/list", "models");

    expect(await answer).toBe("models");
    expect(server.entries).toContainEqual({ direction: "received", message: "not JSON" });
  });

  it("rejects every pending request when the output ends", async () => {
    const server = connectFakeServer();
    const turn = server.client.request("turn/start", {});
    const models = server.client.request("model/list", {});
    const rejections = Promise.all([
      expect(turn).rejects.toThrow("app-server stopped during turn/start"),
      expect(models).rejects.toThrow("app-server stopped during model/list"),
    ]);

    server.output.end();

    await rejections;
  });

  it("rejects at once when app-server has already stopped", async () => {
    const server = connectFakeServer();
    server.output.end();
    await setImmediate();

    await expect(server.client.request("model/list", {})).rejects.toThrow(
      "app-server stopped during model/list",
    );
  });

  it("rejects the pending requests when app-server's input breaks", async () => {
    const server = connectFakeServer();
    const answer = server.client.request("model/list", {});
    const rejection = expect(answer).rejects.toThrow("app-server stopped during model/list");

    server.input.destroy(new Error("write EPIPE"));

    await rejection;
  });
});
