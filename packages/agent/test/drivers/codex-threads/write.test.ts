import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { CodexThreads } from "../../../src/drivers/codex-threads.ts";
import { FIRST, spyOnLogs, temporaryHome } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const { conversationId } = FIRST;

describe("CodexThreads.write", () => {
  it("keeps the thread in the conversation's own file, and leaves no other", () => {
    const home = temporaryHome();
    const threads = new CodexThreads(home);
    threads.write(conversationId, { threadId: "thread-1" });
    threads.write(conversationId, { threadId: "thread-2", instructionsDigest: "abc" });
    const folder = join(home, ".shepod", "codex");
    expect(readdirSync(folder)).toEqual([`${conversationId}.json`]);
    const content = readFileSync(join(folder, `${conversationId}.json`), "utf8");
    expect(JSON.parse(content)).toEqual({ threadId: "thread-2", instructionsDigest: "abc" });
    expect(new CodexThreads(home).read(conversationId)).toEqual({
      threadId: "thread-2",
      instructionsDigest: "abc",
    });
  });

  it("keeps the former file, and only logs, when the disk refuses the new one", () => {
    const lines = spyOnLogs();
    const home = temporaryHome();
    const threads = new CodexThreads(home);
    threads.write(conversationId, { threadId: "thread-1" });
    chmodSync(join(home, ".shepod", "codex"), 0o500);
    threads.write(conversationId, { threadId: "thread-2" });
    expect(threads.read(conversationId)).toEqual({ threadId: "thread-1" });
    expect(lines()).toHaveLength(1);
    expect(JSON.parse(lines()[0] ?? "")).toMatchObject({ level: "error", conversationId });
  });

  it("never writes out of its folder", () => {
    const lines = spyOnLogs();
    const home = temporaryHome();
    mkdirSync(join(home, ".shepod", "codex"), { recursive: true });
    new CodexThreads(home).write("../../outside", { threadId: "thread-1" });
    expect(existsSync(join(home, "outside.json"))).toBe(false);
    expect(lines()).toHaveLength(1);
  });
});
