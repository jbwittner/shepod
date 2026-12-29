import { afterEach, describe, expect, it, vi } from "vitest";

import { deletionsUnderTest } from "../../helpers.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("AgentDeletions.onModuleDestroy", () => {
  it("leaves no timer, even when it never started", () => {
    vi.useFakeTimers();
    const { deletions } = deletionsUnderTest();
    deletions.onModuleDestroy();
    deletions.onModuleInit();
    expect(vi.getTimerCount()).toBe(1);
    deletions.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
