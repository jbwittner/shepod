import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TypeormQuotaStore } from "../../../src/database/typeorm-quota-store.ts";
import {
  type RunningStore,
  startStore,
  storedQuota,
  unconnectedDataSource,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(() => running.stop());

describe("TypeormQuotaStore.load", () => {
  it("gives nothing at first, then what another core stored, sorted by agent and window", async () => {
    const store = new TypeormQuotaStore(running.dataSource);
    expect(await store.load()).toEqual([]);

    const week = storedQuota({ minutes: 10_080, resetsAt: undefined });
    const other = storedQuota({ agent: "another", provider: "codex" });
    await store.save("demo", [week, storedQuota()]);
    await store.save("another", [other]);

    const later = new TypeormQuotaStore(running.dataSource);
    expect(await later.load()).toEqual([other, storedQuota(), week]);
  });

  it("rejects with a code only while the database is not connected", async () => {
    const store = new TypeormQuotaStore(unconnectedDataSource());

    await expect(store.load()).rejects.toMatchObject({
      name: "StoreUnavailableError",
      code: "not_connected",
    });
  });
});
