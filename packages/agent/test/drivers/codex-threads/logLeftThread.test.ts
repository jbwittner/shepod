import { afterEach, describe, expect, it, vi } from "vitest";

import { CodexThreads, logLeftThread } from "../../../src/drivers/codex-threads.ts";
import { FIRST, spyOnLogs, temporaryHome } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const { conversationId } = FIRST;

describe("logLeftThread", () => {
  it("says that a thread stays, and keeps the file that names it", () => {
    const lines = spyOnLogs();
    const threads = new CodexThreads(temporaryHome());
    threads.write(conversationId, { threadId: "thread-1" });
    logLeftThread(threads, conversationId);
    expect(lines()).toHaveLength(1);
    expect(JSON.parse(lines()[0] ?? "")).toMatchObject({ level: "warn", conversationId });
    expect(threads.read(conversationId)).toEqual({ threadId: "thread-1" });
  });

  it("says nothing when Codex never ran the conversation", () => {
    const lines = spyOnLogs();
    logLeftThread(new CodexThreads(temporaryHome()), conversationId);
    expect(lines()).toEqual([]);
  });
});
