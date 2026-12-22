import { describe, expect, it } from "vitest";

import { configurationReaderOf, laterConfigurationOf, SlowCore, unreachable } from "../helpers.ts";

describe("ConfigurationReader.check", () => {
  it("says that it checks, then what the check found", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    const isDone = reader.check();
    expect(page.view).toMatchObject({ isChecking: true, checkMessage: "Checking…" });

    const configuration = laterConfigurationOf();
    await core.answer("/api/configuration/check", { outcome: "new_version", configuration });

    expect(await isDone).toBe(true);
    expect(page.view).toMatchObject({
      configuration,
      isChecking: false,
      checkMessage: "A new version is in use.",
    });
  });

  it("asks for one check at a time", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.check();

    expect(await reader.check()).toBe(false);
    expect(page.view.isChecking).toBe(true);
  });

  it("gives no new configuration when the core cannot be reached", async () => {
    const { reader, page } = configurationReaderOf(unreachable());

    expect(await reader.check()).toBe(false);
    expect(page.view).toMatchObject({
      configuration: undefined,
      isChecking: false,
      checkMessage: "The core cannot be reached. Try again in a moment.",
    });
  });
});
