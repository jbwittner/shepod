import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexSubagents } from "../../../src/drivers/codex-subagents.ts";
import { codexNaming, codexTurnOf } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("CodexSubagents.isStartExpected", () => {
  it("is true from the time a sub-agent is given work until its turn starts", () => {
    const subagents = new CodexSubagents();
    expect(subagents.isStartExpected("main")).toBe(false);
    subagents.receive("item/started", codexNaming("main", "child", "/root/a"));
    expect(subagents.isStartExpected("main")).toBe(true);
    expect(subagents.isStartExpected("other")).toBe(false);
    subagents.receive("turn/started", codexTurnOf("child", "turn-c"));
    expect(subagents.isStartExpected("main")).toBe(false);
  });

  it("is true again for more work, but not for the news that a sub-agent has ended", () => {
    const subagents = new CodexSubagents();
    subagents.receive("item/started", codexNaming("main", "child", "/root/a"));
    subagents.receive("turn/started", codexTurnOf("child", "turn-c"));
    subagents.receive("turn/completed", codexTurnOf("child", "turn-c", "completed"));
    subagents.receive("item/started", codexNaming("main", "child", "/root/a", "completed"));
    expect(subagents.isStartExpected("main")).toBe(false);
    subagents.receive("item/started", codexNaming("main", "child", "/root/a", "interacted"));
    expect(subagents.isStartExpected("main")).toBe(true);
  });

  it("is true again at the end of a turn during which it was given more work", () => {
    const subagents = new CodexSubagents();
    subagents.receive("item/started", codexNaming("main", "child", "/root/a"));
    subagents.receive("turn/started", codexTurnOf("child", "turn-c"));
    subagents.receive("item/started", codexNaming("main", "child", "/root/a", "interacted"));
    expect(subagents.isStartExpected("main")).toBe(false);
    vi.advanceTimersByTime(60_000);
    subagents.receive("turn/completed", codexTurnOf("child", "turn-c", "interrupted"));
    expect(subagents.isStartExpected("main")).toBe(true);
    subagents.receive("turn/started", codexTurnOf("child", "turn-d"));
    subagents.receive("turn/completed", codexTurnOf("child", "turn-d", "completed"));
    expect(subagents.isStartExpected("main")).toBe(false);
  });

  it("is true for five seconds after a sub-agent was created: its turn always comes", () => {
    const subagents = new CodexSubagents();
    subagents.receive("item/started", codexNaming("main", "child", "/root/a"));
    vi.advanceTimersByTime(4_999);
    expect(subagents.isStartExpected("main")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(subagents.isStartExpected("main")).toBe(false);
  });

  it("is false after two seconds: a message alone starts no turn", () => {
    const subagents = new CodexSubagents();
    subagents.receive("item/started", codexNaming("main", "child", "/root/a", "interacted"));
    vi.advanceTimersByTime(1_999);
    expect(subagents.isStartExpected("main")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(subagents.isStartExpected("main")).toBe(false);
  });
});
