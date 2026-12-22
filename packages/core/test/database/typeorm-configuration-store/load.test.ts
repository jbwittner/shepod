import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { StoredConfiguration } from "../../../src/configuration/configuration-store.ts";
import { TypeormConfigurationStore } from "../../../src/database/typeorm-configuration-store.ts";
import { COMMIT, REPOSITORY, type RunningStore, startStore } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** A version whose texts hold what jsonb would refuse. */
const STORED: StoredConfiguration = {
  ...REPOSITORY,
  readAt: new Date("2026-12-22T10:00:00Z"),
  failingSince: undefined,
  configuration: {
    commit: COMMIT,
    agents: [
      { name: "a\0b", skillFolders: [], result: { kind: "refused", message: "wrong \ud800" } },
    ],
    skills: [],
  },
};

let running: RunningStore;
let store: TypeormConfigurationStore;

beforeAll(async () => {
  running = await startStore();
  store = new TypeormConfigurationStore(running.dataSource);
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(() => running.stop());

describe("TypeormConfigurationStore.load", () => {
  it("gives nothing before the first version", async () => {
    expect(await store.load(REPOSITORY.url, REPOSITORY.branch)).toBeUndefined();
  });

  it("gives the version of this branch of this repository only", async () => {
    await store.save(STORED);

    expect(await store.load(REPOSITORY.url, REPOSITORY.branch)).toEqual(STORED);
    expect(await store.load(REPOSITORY.url, "other")).toBeUndefined();
    expect(await store.load("https://other.test/", REPOSITORY.branch)).toBeUndefined();
  });

  it("ignores a version that this core no longer understands", async () => {
    await store.save(STORED);
    await running.dataSource.query(`UPDATE configuration SET content = '{"commit": 1}'`);

    expect(await store.load(REPOSITORY.url, REPOSITORY.branch)).toBeUndefined();
  });

  it("rejects with a code only once the database is gone", async () => {
    await running.dataSource.destroy();

    await expect(store.load(REPOSITORY.url, REPOSITORY.branch)).rejects.toMatchObject({
      name: "StoreUnavailableError",
      code: "not_connected",
    });
  });
});
