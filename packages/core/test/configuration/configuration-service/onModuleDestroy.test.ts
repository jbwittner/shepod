import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configurationUnderTest } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ConfigurationService.onModuleDestroy", () => {
  it("checks no more", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);

    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(source.checks).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends the check in progress", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    let signal: AbortSignal | undefined;
    source.latestCommit = (given?: AbortSignal): Promise<string> => {
      signal = given;
      return new Promise(() => {});
    };
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);

    service.onModuleDestroy();

    expect(signal?.aborted).toBe(true);
  });
});
