import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchSession, settle } from "../../helpers.ts";

// Only the regular looks see a change of the login: the events of the system come when they want.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, watch: () => ({ on: vi.fn(), close: vi.fn() }) };
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A model as Codex describes it, which takes these inputs. */
function codexModel(model: string, inputModalities: string[]): Record<string, unknown> {
  return { model, hidden: false, supportedReasoningEfforts: [], inputModalities };
}

describe("CodexSession.takesImages", () => {
  it("is false only for a model that Codex says to take text only", async () => {
    const data = [codexModel("gpt-6.3", ["text", "image"]), codexModel("gpt-6.2", ["text"])];
    const { session } = benchSession({
      answers: { "model/list": () => ({ data, nextCursor: null }) },
    });
    expect(session.takesImages("gpt-6.2")).toBe(true);
    session.start();
    await settle();
    expect(session.takesImages("gpt-6.3")).toBe(true);
    expect(session.takesImages("gpt-6.2")).toBe(false);
    expect(session.takesImages("gpt-6.9")).toBe(true);
  });
});
