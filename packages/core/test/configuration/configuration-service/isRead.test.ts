import { describe, expect, it } from "vitest";

import { configurationUnderTest, defaultConfiguration } from "../../helpers.ts";

describe("ConfigurationService.isRead", () => {
  it("is true without a repository", () => {
    expect(defaultConfiguration().isRead).toBe(true);
  });

  it("is false until a version is known, even after a check that failed", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    source.failure = "The Git host cannot be reached.";
    await service.check();
    expect(service.isRead).toBe(false);
    source.failure = undefined;
    await service.check();
    expect(service.isRead).toBe(true);
  });

  it("is true with the stored version, while the Git host is down", async () => {
    const first = configurationUnderTest("{ demo: { profile: base } }");
    await first.service.check();
    const second = configurationUnderTest("{}", {}, first.store);
    second.source.failure = "The Git host cannot be reached.";
    await second.service.check();
    expect(second.service.isRead).toBe(true);
  });
});
