import { afterEach, describe, expect, it, vi } from "vitest";

import { CodexRequestError } from "../../../src/drivers/codex-rpc.ts";
import { connectCodexClient, flushStreams, spyOnLogs } from "../../helpers.ts";

/** More than the longest line that the client keeps, in pieces of this size. */
const PIECE = "a".repeat(1024 * 1024);
const TOO_MANY_PIECES = 33;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("CodexClient.request", () => {
  it("sends one line, with an id of its own, and resolves to the result", async () => {
    const { client, output, received } = connectCodexClient();
    const first = client.request("model/list", { cursor: null });
    const second = client.request("account/read", {});
    await flushStreams();
    expect(received()).toEqual([
      { id: 1, method: "model/list", params: { cursor: null } },
      { id: 2, method: "account/read", params: {} },
    ]);
    output.write('{"id":2,"result":"second"}\n{"id":1,"result":"first"}\n');
    expect(await Promise.all([first, second])).toEqual(["first", "second"]);
  });

  it("reads an answer cut at any byte, even inside a character", async () => {
    const { client, output } = connectCodexClient();
    const answer = client.request("thread/start", {});
    for (const byte of Buffer.from('{"id":1,"result":"é 🐑"}\n')) {
      output.write(Buffer.from([byte]));
    }
    expect(await answer).toBe("é 🐑");
  });

  it("keeps a text that holds U+2028 on one line", async () => {
    const { client, output, received } = connectCodexClient();
    const answer = client.request("turn/start", { text: "a\u2028b" });
    output.write('{"id":1,"result":"c\u2028d"}\n');
    expect(await answer).toBe("c\u2028d");
    expect(received()).toEqual([{ id: 1, method: "turn/start", params: { text: "a\u2028b" } }]);
  });

  it("ignores the lines that are not messages, and logs it once without their content", async () => {
    const lines = spyOnLogs();
    const { client, output } = connectCodexClient();
    const answer = client.request("thread/start", {});
    output.write('secret words\n\n["secret list"]\n{"id":1,"result":"ok"}\n');
    expect(await answer).toBe("ok");
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('"level":"warn"');
    expect(lines()[0]).not.toContain("secret");
  });

  it("ignores an answer that nobody waits for", async () => {
    const { client, output } = connectCodexClient();
    const answer = client.request("thread/start", {});
    output.write(
      '{"id":7,"result":"other"}\n{"id":"1","result":"text id"}\n{"id":1,"result":"ok"}\n',
    );
    expect(await answer).toBe("ok");
  });

  it("rejects a refused request with the code, the words and the method", async () => {
    const { client, output } = connectCodexClient();
    const answer = client.request("thread/resume", {});
    output.write('{"id":1,"error":{"code":-32600,"message":"no rollout found","data":null}}\n');
    const error: unknown = await answer.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(CodexRequestError);
    expect(error).toMatchObject({
      code: -32600,
      method: "thread/resume",
      message: "no rollout found",
    });
  });

  it("rejects when no answer comes in the time given, and ignores the late one", async () => {
    vi.useFakeTimers();
    const { client, output } = connectCodexClient();
    const answer = client.request("account/read", {}, 20_000);
    const failure = expect(answer).rejects.toThrow("codex did not answer account/read in 20000 ms");
    await vi.advanceTimersByTimeAsync(19_999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    output.write('{"id":1,"result":"late"}\n');
    const next = client.request("account/read", {});
    output.write('{"id":2,"result":"next"}\n');
    expect(await next).toBe("next");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives an answer 30 s when no time is given", async () => {
    vi.useFakeTimers();
    const { client } = connectCodexClient();
    const failure = expect(client.request("account/read", {})).rejects.toThrow("in 30000 ms");
    await vi.advanceTimersByTimeAsync(30_000);
    await failure;
  });

  it("waits without a limit when that is asked, and leaves no timer", async () => {
    vi.useFakeTimers();
    const { client, output } = connectCodexClient();
    const answer = client.request("turn/start", {}, Infinity);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(3_600_000);
    output.write('{"id":1,"result":"late"}\n');
    expect(await answer).toBe("late");
  });

  it("rejects every pending request when the output ends, once its last lines are read", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { client, output } = connectCodexClient();
    const answered = client.request("thread/start", {});
    const pending = [client.request("turn/start", {}), client.request("model/list", {})];
    // The last line has no end, as when the process dies just after it.
    output.end('{"id":1,"result":"in time"}');
    const results = await Promise.allSettled(pending);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    await expect(pending[0]).rejects.toThrow("codex ended during turn/start");
    expect(await answered).toBe("in time");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects the pending requests when the output breaks", async () => {
    const { client, output } = connectCodexClient();
    const answer = client.request("turn/start", {});
    output.destroy(new Error("broken"));
    await expect(answer).rejects.toThrow("codex ended during turn/start");
  });

  it("still gives an answer received after the input broke", async () => {
    const { client, input, output } = connectCodexClient();
    const answer = client.request("turn/start", {});
    input.destroy(new Error("EPIPE"));
    await flushStreams();
    output.write('{"id":1,"result":"ok"}\n');
    expect(await answer).toBe("ok");
  });

  it("rejects at once when codex ended, or can no longer be written to", async () => {
    const ended = connectCodexClient();
    ended.output.end();
    await flushStreams();
    await expect(ended.client.request("turn/start", {})).rejects.toThrow(
      "codex ended during turn/start",
    );
    const closed = connectCodexClient();
    closed.input.end();
    await expect(closed.client.request("turn/start", {})).rejects.toThrow(
      "codex ended during turn/start",
    );
  });

  it("gives up on a line without end, says so once, and logs nothing of it", async () => {
    const lines = spyOnLogs();
    const { client, output, overflowCount } = connectCodexClient();
    const answer = client.request("turn/start", {});
    const failure = expect(answer).rejects.toThrow("codex ended during turn/start");
    for (let count = 0; count < TOO_MANY_PIECES; count += 1) {
      output.write(PIECE);
    }
    await failure;
    await flushStreams();
    expect(overflowCount()).toBe(1);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('"level":"error"');
    expect(lines()[0]).not.toContain("aaa");
  });

  it("reads a long line that stays under the limit", async () => {
    const { client, output, overflowCount } = connectCodexClient();
    const answer = client.request("thread/read", {});
    output.write('{"id":1,"result":"');
    for (let count = 0; count < TOO_MANY_PIECES - 2; count += 1) {
      output.write(PIECE);
    }
    output.write('"}\n');
    expect(await answer).toHaveLength(PIECE.length * (TOO_MANY_PIECES - 2));
    expect(overflowCount()).toBe(0);
  });
});
