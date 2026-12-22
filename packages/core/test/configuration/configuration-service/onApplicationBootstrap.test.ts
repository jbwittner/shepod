import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfigurationService } from "../../../src/configuration/configuration.service.ts";
import { configurationUnderTest, InMemoryConfigurationStore } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ConfigurationService.onApplicationBootstrap", () => {
  it("checks at once, then every minute", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");

    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.resolve("demo").kind).toBe("ready");
    await vi.advanceTimersByTimeAsync(59_999);
    expect(source.checks).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(source.checks).toBe(2);
  });

  it("goes on after a failure", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    source.failure = "The Git host cannot be reached.";

    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    source.failure = undefined;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(service.resolve("demo").kind).toBe("ready");
  });

  it("tries again after two seconds while the database is not connected yet", async () => {
    const { service, store } = configurationUnderTest("{ demo: { profile: base } }");
    store.isFailing = true;

    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(1_000);
    store.isFailing = false;
    await vi.advanceTimersByTimeAsync(1_000);

    expect(service.resolve("demo").kind).toBe("ready");
  });

  it("does nothing without a repository", () => {
    const service = new ConfigurationService(undefined, new InMemoryConfigurationStore());

    service.onApplicationBootstrap();

    expect(vi.getTimerCount()).toBe(0);
  });
});
