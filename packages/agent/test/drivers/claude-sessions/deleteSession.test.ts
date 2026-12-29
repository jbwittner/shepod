import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ClaudeSessions } from "../../../src/drivers/claude-sessions.ts";
import { FakeClaudeSdk, FIRST, OTHER, temporaryHome, writeFiles } from "../../helpers.ts";

const { conversationId } = FIRST;
const FOLDER = `/home/node/sessions/${conversationId}`;
const PROJECT = `projects/-home-node-sessions-${conversationId}`;

describe("ClaudeSessions.deleteSession", () => {
  it("asks the SDK to delete a session that exists, in the folder of the conversation", async () => {
    const claude = new FakeClaudeSdk({ messages: [] });
    const sessions = new ClaudeSessions(claude.sdk, temporaryHome());
    await sessions.deleteSession(conversationId, FOLDER);
    expect(claude.deletedSessions).toEqual([]);
    claude.hasSession = true;
    await sessions.deleteSession(conversationId, FOLDER);
    expect(claude.deletedSessions).toEqual([{ id: conversationId, dir: FOLDER }]);
  });

  it("removes what the SDK leaves of this conversation, and nothing of another", async () => {
    const configFolder = temporaryHome();
    writeFiles(configFolder, {
      [`${PROJECT}/memory/MEMORY.md`]: "",
      [`${PROJECT}-shop--claude-worktrees-one/session.jsonl`]: "",
      [`session-env/${conversationId}/a`]: "",
      [`file-history/${conversationId}/b`]: "",
      [`projects/-home-node-sessions-${OTHER.conversationId}/memory/MEMORY.md`]: "",
      [`session-env/${OTHER.conversationId}/a`]: "",
      ".credentials.json": "",
    });
    const claude = new FakeClaudeSdk({ messages: [] });
    await new ClaudeSessions(claude.sdk, configFolder).deleteSession(conversationId, FOLDER);
    const left = [
      PROJECT,
      `${PROJECT}-shop--claude-worktrees-one`,
      `session-env/${conversationId}`,
    ];
    for (const path of [...left, `file-history/${conversationId}`]) {
      expect(existsSync(join(configFolder, path)), path).toBe(false);
    }
    expect(existsSync(join(configFolder, `session-env/${OTHER.conversationId}/a`))).toBe(true);
    expect(
      existsSync(
        join(configFolder, `projects/-home-node-sessions-${OTHER.conversationId}/memory/MEMORY.md`),
      ),
    ).toBe(true);
    expect(existsSync(join(configFolder, ".credentials.json"))).toBe(true);
  });

  it("does nothing before Claude Code ever ran", async () => {
    const claude = new FakeClaudeSdk({ messages: [] });
    const sessions = new ClaudeSessions(claude.sdk, join(temporaryHome(), "none"));
    await sessions.deleteSession(conversationId, FOLDER);
  });

  it("rejects when something stays", async () => {
    const configFolder = temporaryHome();
    mkdirSync(join(configFolder, PROJECT), { recursive: true });
    chmodSync(join(configFolder, "projects"), 0o555);
    const claude = new FakeClaudeSdk({ messages: [] });
    const sessions = new ClaudeSessions(claude.sdk, configFolder);
    await expect(sessions.deleteSession(conversationId, FOLDER)).rejects.toThrow();
  });
});
