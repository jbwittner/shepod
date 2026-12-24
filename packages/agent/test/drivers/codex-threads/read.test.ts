import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { CodexThreads } from "../../../src/drivers/codex-threads.ts";
import { FIRST, OTHER, spyOnLogs, temporaryHome } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const { conversationId } = FIRST;

/** Leaves this content where the thread of the demo conversation is kept, and gives the home. */
function homeWith(content: string): string {
  const home = temporaryHome();
  const folder = join(home, ".shepod", "codex");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${conversationId}.json`), content);
  return home;
}

describe("CodexThreads.read", () => {
  it("gives what another process wrote, conversation by conversation", () => {
    const home = homeWith('{"threadId":"thread-1","instructionsDigest":"abc"}');
    const threads = new CodexThreads(home);
    expect(threads.read(conversationId)).toEqual({
      threadId: "thread-1",
      instructionsDigest: "abc",
    });
    expect(threads.read(OTHER.conversationId)).toBeUndefined();
  });

  it("knows no thread without a file, and says nothing", () => {
    const lines = spyOnLogs();
    expect(new CodexThreads(temporaryHome()).read(conversationId)).toBeUndefined();
    expect(lines()).toEqual([]);
  });

  it.each(['{"threadId":"secret words', '{"threadId":["secret words"]}', '{"threadId":""}', ""])(
    "knows no thread from the file %j, and quotes nothing of it",
    (content) => {
      const lines = spyOnLogs();
      expect(new CodexThreads(homeWith(content)).read(conversationId)).toBeUndefined();
      expect(lines()).toHaveLength(1);
      expect(JSON.parse(lines()[0] ?? "")).toMatchObject({ level: "warn", conversationId });
      expect(lines()[0]).not.toContain("secret");
    },
  );

  it("knows no thread from what is not a file", () => {
    const lines = spyOnLogs();
    const home = temporaryHome();
    mkdirSync(join(home, ".shepod", "codex", `${conversationId}.json`), { recursive: true });
    expect(new CodexThreads(home).read(conversationId)).toBeUndefined();
    expect(lines()).toHaveLength(1);
  });

  it("never reads out of its folder", () => {
    spyOnLogs();
    const home = temporaryHome();
    writeFileSync(join(home, "outside.json"), '{"threadId":"thread-1"}');
    mkdirSync(join(home, ".shepod", "codex"), { recursive: true });
    expect(new CodexThreads(home).read("../../outside")).toBeUndefined();
  });
});
