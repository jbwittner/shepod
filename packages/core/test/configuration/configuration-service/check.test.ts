import { log } from "@jbwittner/shepod-common";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ConfigurationService } from "../../../src/configuration/configuration.service.ts";
import { CONFIGURATION_ID, ConfigurationEntity } from "../../../src/database/entities.ts";
import { TypeormConfigurationStore } from "../../../src/database/typeorm-configuration-store.ts";
import {
  configurationUnderTest,
  FakeSource,
  NEXT_COMMIT,
  packedWithProviderAndModel,
  REPOSITORY,
  startStore,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

vi.mock("@jbwittner/shepod-common", { spy: true });

beforeEach(() => {
  vi.mocked(log).mockReset();
});

describe("ConfigurationService.check", () => {
  it("reads a new version, then finds nothing new", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");

    expect(await service.check()).toBe("new_version");
    expect(await service.check()).toBe("unchanged");
    expect(source.downloads).toBe(1);
    source.commit = NEXT_COMMIT;
    expect(await service.check()).toBe("new_version");
    expect(service.view([]).version?.commit).toBe(NEXT_COMMIT);
  });

  it("does not start while another runs: both give the same outcome", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    const gate = Promise.withResolvers<undefined>();
    source.gate = gate.promise;

    const checks = [service.check(), service.check()];
    gate.resolve(undefined);

    expect(await Promise.all(checks)).toEqual(["new_version", "new_version"]);
    expect(source.checks).toBe(1);
  });

  it("keeps the last version when the host fails, and says since when until it works", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-22T10:00:00Z") });
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    await service.check();
    source.failure = "The Git host cannot be reached.";

    vi.setSystemTime("2026-12-22T10:01:00Z");
    expect(await service.check()).toBe("failed");
    vi.setSystemTime("2026-12-22T10:02:00Z");
    expect(await service.check()).toBe("failed");

    expect(service.resolve("demo").kind).toBe("ready");
    expect(service.view([]).lastCheck).toEqual({
      at: "2026-12-22T10:02:00.000Z",
      error: "The Git host cannot be reached.",
      failingSince: "2026-12-22T10:01:00.000Z",
    });
    source.failure = undefined;
    expect(await service.check()).toBe("unchanged");
    expect(service.view([]).lastCheck).toEqual({ at: "2026-12-22T10:02:00.000Z" });
    vi.useRealTimers();
  });

  it("logs a failure once, not at each check", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    source.failure = "The Git host cannot be reached.";

    await service.check();
    await service.check();

    const failures = vi.mocked(log).mock.calls.filter(([level]) => level === "warn");
    expect(failures).toEqual([
      ["warn", "configuration not checked", { reason: "The Git host cannot be reached." }],
    ]);
  });

  it("starts again from the stored version while the host is down, with the same date", async () => {
    const first = configurationUnderTest("{ demo: { profile: base } }");
    await first.service.check();
    first.source.failure = "The Git host cannot be reached.";
    await first.service.check();
    const { failingSince } = first.service.view([]).lastCheck ?? {};

    const second = configurationUnderTest("{}", {}, first.store);
    second.source.failure = "The Git host cannot be reached.";

    expect(await second.service.check()).toBe("failed");
    expect(second.service.resolve("demo").kind).toBe("ready");
    expect(second.service.view([]).lastCheck?.failingSince).toBe(failingSince);
  });

  it("does not use the version of another repository or another branch", async () => {
    const { service, source, store } = configurationUnderTest("{ demo: { profile: base } }");
    await service.check();
    if (store.stored !== undefined) {
      store.stored = { ...store.stored, branch: "another" };
    }
    const other = configurationUnderTest("{}", {}, store);
    other.source.failure = "The Git host cannot be reached.";
    await other.service.check();

    expect(source.downloads).toBe(1);
    expect(other.service.view([]).version).toBeUndefined();
  });

  it("reads the same commit again once after a start: this core may check it otherwise", async () => {
    const first = configurationUnderTest("{ demo: { profile: base } }");
    await first.service.check();
    const second = configurationUnderTest("{ demo: { unknown: 1 } }", {}, first.store);

    expect(await second.service.check()).toBe("unchanged");
    expect(second.service.resolve("demo").kind).toBe("refused");
    expect(await second.service.check()).toBe("unchanged");
    expect(second.source.downloads).toBe(1);
  });

  it("does not use a version that could not be stored, which a restart would lose", async () => {
    const { service, source, store } = configurationUnderTest("{ demo: { profile: base } }");
    await service.check();
    source.commit = NEXT_COMMIT;
    store.isFailing = true;

    expect(await service.check()).toBe("failed");
    expect(service.view([]).version?.commit).not.toBe(NEXT_COMMIT);
    expect(service.view([]).lastCheck?.error).toBe("The database is unavailable.");
    store.isFailing = false;
    expect(await service.check()).toBe("new_version");
  });

  it("does not quote an unexpected error", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    source.latestCommit = (): Promise<string> => Promise.reject(new Error("SECRET"));

    expect(await service.check()).toBe("failed");
    expect(service.view([]).lastCheck?.error).toBe("The repository could not be checked.");
    expect(JSON.stringify(vi.mocked(log).mock.calls)).not.toContain("SECRET");
  });

  it("logs the name of an unexpected error, which the user is not shown", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    const failure = Object.assign(new TypeError("secret"), { code: "ENOSPC" });
    vi.spyOn(source, "readTree").mockRejectedValue(failure);

    expect(await service.check()).toBe("failed");

    expect(log).toHaveBeenCalledWith("error", "a check failed unexpectedly", {
      error: "TypeError",
      code: "ENOSPC",
    });
    expect(service.view([]).lastCheck?.error).toBe("The repository could not be checked.");
  });

  it("logs a failure again when its reason changes", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    source.failure = "One.";
    await service.check();
    source.failure = "Two.";
    await service.check();
    await service.check();

    const reasons = vi
      .mocked(log)
      .mock.calls.filter(([, message]) => message === "configuration not checked")
      .map(([, , fields]) => fields);
    expect(reasons).toEqual([{ reason: "One." }, { reason: "Two." }]);
  });

  it(
    "starts on a version that an earlier core stored, as if it had read nothing",
    async () => {
      const running = await startStore();
      onTestFinished(() => running.stop());
      await running.dataSource.getRepository(ConfigurationEntity).save({
        id: CONFIGURATION_ID,
        ...REPOSITORY,
        readAt: new Date(),
        failingSince: null,
        content: packedWithProviderAndModel(),
      });
      const source = new FakeSource();
      source.failure = "The Git host cannot be reached.";
      const store = new TypeormConfigurationStore(running.dataSource);
      const service = new ConfigurationService({ ...REPOSITORY, source }, store);
      onTestFinished(() => {
        service.onModuleDestroy();
      });

      expect(await service.check()).toBe("failed");

      expect(service.resolve("a")).toEqual({
        kind: "refused",
        message: "The configuration repository has not been read yet.",
      });
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
