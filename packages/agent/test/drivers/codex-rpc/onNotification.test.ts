import { afterEach, describe, expect, it, vi } from "vitest";

import { connectCodexClient, flushStreams } from "../../helpers.ts";

/** A notification as Codex writes it. */
const STARTED = '{"method":"turn/started","params":{"threadId":"t"},"emittedAtMs":1}\n';

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CodexClient.onNotification", () => {
  it("gives each notification to every listener, in order", async () => {
    const { client, output } = connectCodexClient();
    const first = vi.fn();
    const second = vi.fn();
    client.onNotification(first);
    client.onNotification(second);
    output.write(`${STARTED}{"method":"turn/completed"}\n`);
    await flushStreams();
    const expected = [
      ["turn/started", { threadId: "t" }],
      ["turn/completed", undefined],
    ];
    expect(first.mock.calls).toEqual(expected);
    expect(second.mock.calls).toEqual(expected);
  });

  it("returns a function that removes this listener only, even while a notification is given", async () => {
    const { client, output } = connectCodexClient();
    const kept = vi.fn();
    const removed = vi.fn(() => {
      remove();
    });
    const remove = client.onNotification(removed);
    client.onNotification(kept);
    output.write(STARTED);
    output.write(STARTED);
    await flushStreams();
    expect(removed).toHaveBeenCalledTimes(1);
    expect(kept).toHaveBeenCalledTimes(2);
  });

  it("goes on when a listener throws, and logs nothing of the error", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { client, output } = connectCodexClient();
    const next = vi.fn();
    client.onNotification(() => {
      throw new Error("secret words");
    });
    client.onNotification(next);
    const answer = client.request("turn/start", {});
    output.write(`${STARTED}{"id":1,"result":"ok"}\n`);
    expect(await answer).toBe("ok");
    expect(next).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).toContain("turn/started");
    expect(String(log.mock.calls[0]?.[0])).not.toContain("secret");
  });

  it.each([
    ["item/commandExecution/requestApproval", 0],
    ["item/tool/requestUserInput", "request-1"],
  ])("does not give the request %s of codex, which gets an error", async (method, id) => {
    const { client, output, received } = connectCodexClient();
    const listener = vi.fn();
    client.onNotification(listener);
    output.write(`${JSON.stringify({ id, method, params: { command: "ls" } })}\n`);
    await flushStreams();
    expect(received()).toEqual([
      { id, error: { code: -32601, message: `Shepod does not answer ${method}` } },
    ]);
    expect(listener).not.toHaveBeenCalled();
  });
});
