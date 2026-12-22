import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TypeormConfigurationStore } from "../../../src/database/typeorm-configuration-store.ts";
import { COMMIT, NEXT_COMMIT, REPOSITORY, type RunningStore, startStore } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;
let store: TypeormConfigurationStore;

beforeAll(async () => {
  running = await startStore();
  store = new TypeormConfigurationStore(running.dataSource);
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(() => running.stop());

describe("TypeormConfigurationStore.save", () => {
  it("replaces the previous version, with the date of the first failure", async () => {
    const readAt = new Date("2026-12-22T10:00:00Z");
    const failingSince = new Date("2026-12-22T11:00:00Z");
    const first = {
      ...REPOSITORY,
      readAt,
      failingSince,
      configuration: { commit: COMMIT, agents: [], skills: [] },
    };
    const second = {
      ...first,
      url: "https://other.test/",
      failingSince: undefined,
      configuration: { commit: NEXT_COMMIT, agents: [], skills: [] },
    };

    await store.save(first);
    expect(await store.load(first.url, first.branch)).toEqual(first);
    await store.save(second);

    expect(await store.load(second.url, second.branch)).toEqual(second);
    expect(await running.dataSource.query("SELECT count(*)::int FROM configuration")).toEqual([
      { count: 1 },
    ]);
  });

  it("rejects with a code only once the database is gone", async () => {
    await running.dataSource.destroy();
    const version = {
      ...REPOSITORY,
      readAt: new Date(),
      failingSince: undefined,
      configuration: { commit: COMMIT, agents: [], skills: [] },
    };

    await expect(store.save(version)).rejects.toMatchObject({ code: "not_connected" });
  });
});
