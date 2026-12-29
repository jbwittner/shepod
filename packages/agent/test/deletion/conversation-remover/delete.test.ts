import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { FIRST, removerOf, spyOnLogs, writeFiles } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const { conversationId } = FIRST;
const DONE = { type: "conversation_deleted", conversationId, result: "done" };
const FAILED = { ...DONE, result: "failed" };

describe("ConversationRemover.delete", () => {
  it("ends the turns, then removes the sessions, then the folder", async () => {
    const { remover, folder, steps } = removerOf();
    writeFiles(folder, { "shop/a.ts": "" });
    expect(await remover.delete(conversationId)).toEqual(DONE);
    expect(steps).toEqual(["turns", "session 1, folder there", "session 2, folder there"]);
    expect(existsSync(folder)).toBe(false);
  });

  it("removes the files attached to the messages, which are beside the folder", async () => {
    const { remover, folder } = removerOf();
    const attachments = `${folder}--attachments`;
    writeFiles(folder, { "a.ts": "" });
    writeFiles(attachments, { "7c9e6679-7425-40de-944b-e07fc1f90ae8/screen.png": "" });
    expect(await remover.delete(conversationId)).toEqual(DONE);
    expect(existsSync(attachments)).toBe(false);
    expect(existsSync(folder)).toBe(false);
  });

  it("is done when nothing is left of the conversation", async () => {
    const { remover } = removerOf();
    expect(await remover.delete(conversationId)).toEqual(DONE);
    expect(await remover.delete(conversationId)).toEqual(DONE);
  });

  it("removes the rest when a session cannot be, and says that it failed without a path", async () => {
    const lines = spyOnLogs();
    const error = Object.assign(new Error("secret/path"), { code: "EPERM" });
    const { remover, folder, steps } = removerOf({ failure: error });
    writeFiles(folder, { "a.ts": "" });
    expect(await remover.delete(conversationId)).toEqual(FAILED);
    expect(steps).toHaveLength(3);
    expect(existsSync(folder)).toBe(false);
    expect(lines()).toHaveLength(1);
    expect(JSON.parse(lines()[0] ?? "")).toMatchObject({ conversationId, code: "EPERM" });
    expect(lines()[0]).not.toContain("secret/path");
  });

  it("fails when the folder stays, and tries again when asked again", async () => {
    spyOnLogs();
    const { remover, folder } = removerOf();
    writeFiles(folder, { "a.ts": "" });
    chmodSync(join(folder, ".."), 0o555);
    expect(await remover.delete(conversationId)).toEqual(FAILED);
    chmodSync(join(folder, ".."), 0o755);
    expect(await remover.delete(conversationId)).toEqual(DONE);
    expect(existsSync(folder)).toBe(false);
  });

  it("joins the removal in progress when it is asked twice", async () => {
    const held = Promise.withResolvers<undefined>();
    const { remover, steps } = removerOf({ turnsEnd: held.promise });
    const first = remover.delete(conversationId);
    const second = remover.delete(conversationId);
    held.resolve(undefined);
    expect(await Promise.all([first, second])).toEqual([DONE, DONE]);
    expect(steps.filter((step) => step === "turns")).toHaveLength(1);
  });

  it("leaves the other conversations", async () => {
    const { remover, folder } = removerOf();
    const other = join(folder, "..", "7c9e6679-7425-40de-944b-e07fc1f90ae8");
    writeFiles(other, { "a.ts": "" });
    await remover.delete(conversationId);
    expect(existsSync(join(other, "a.ts"))).toBe(true);
  });
});
