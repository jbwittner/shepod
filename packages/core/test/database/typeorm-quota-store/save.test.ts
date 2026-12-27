import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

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
let store: TypeormQuotaStore;

beforeAll(async () => {
  running = await startStore();
  store = new TypeormQuotaStore(running.dataSource);
}, POSTGRES_TEST_TIMEOUT_MS);

beforeEach(async () => {
  await running.dataSource.query("DELETE FROM quotas");
});

afterAll(() => running.stop());

describe("TypeormQuotaStore.save", () => {
  it("replaces the windows given, and leaves the others", async () => {
    const week = storedQuota({ minutes: 10_080, usedPercent: 18.5, resetsAt: undefined });
    const later = storedQuota({ usedPercent: 43 });

    await store.save("demo", [storedQuota({ usedPercent: 42 }), week]);
    await store.save("demo", [later]);

    expect(await store.load()).toEqual([later, week]);
  });

  it("drops what the agent read of another account or provider, and nothing of another agent", async () => {
    const week = storedQuota({ minutes: 10_080 });
    const other = storedQuota({ agent: "other" });
    const newAccount = storedQuota({ account: "b".repeat(64) });
    const newProvider = storedQuota({ provider: "codex" });

    await store.save("other", [other]);
    await store.save("demo", [storedQuota(), week]);
    await store.save("demo", [newAccount]);
    expect(await store.load()).toEqual([newAccount, other]);

    await store.save("demo", [storedQuota(), week]);
    await store.save("demo", [newProvider]);
    expect(await store.load()).toEqual([newProvider, other]);
  });

  it("rejects with a code only once the database is gone", async () => {
    const gone = new TypeormQuotaStore(unconnectedDataSource());

    await expect(gone.save("demo", [storedQuota()])).rejects.toMatchObject({
      name: "StoreUnavailableError",
      code: "not_connected",
    });
  });
});
