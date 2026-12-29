import { chmodSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CodexThreads } from "../../../src/drivers/codex-threads.ts";
import { FIRST, OTHER, temporaryHome } from "../../helpers.ts";

const { conversationId } = FIRST;

describe("CodexThreads.delete", () => {
  it("forgets the thread of this conversation only, and does nothing without one", () => {
    const home = temporaryHome();
    const threads = new CodexThreads(home);
    threads.delete(conversationId);
    threads.write(conversationId, { threadId: "thread-1" });
    threads.write(OTHER.conversationId, { threadId: "thread-2" });
    threads.delete(conversationId);
    expect(threads.read(conversationId)).toBeUndefined();
    expect(readdirSync(join(home, ".shepod", "codex"))).toEqual([`${OTHER.conversationId}.json`]);
  });

  it("throws when the disk refuses, so that it is tried again", () => {
    const home = temporaryHome();
    const threads = new CodexThreads(home);
    threads.write(conversationId, { threadId: "thread-1" });
    chmodSync(join(home, ".shepod", "codex"), 0o500);
    expect(() => {
      threads.delete(conversationId);
    }).toThrow("EACCES");
  });

  it("never deletes out of its folder", () => {
    expect(() => {
      new CodexThreads(temporaryHome()).delete("../../other");
    }).toThrow();
  });
});
