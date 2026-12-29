import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { databaseOptions } from "../../../../src/database/database-options.ts";
import { startPostgres } from "../../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** The foreign key by which a deleted turn had the whole table of the events read. */
const EVENTS_KEY = "SELECT 1 AS found FROM pg_constraint WHERE conname = 'events_turn_id_fkey'";

let postgres: Awaited<ReturnType<typeof startPostgres>>;
let dataSource: DataSource;

beforeAll(async () => {
  postgres = await startPostgres();
  dataSource = new DataSource(databaseOptions(postgres.getConnectionUri()));
  await dataSource.initialize();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await dataSource.destroy();
  await postgres.stop();
});

describe("CreatePendingDeletions.down", () => {
  it("drops the table and puts the foreign key back, which up can undo again", async () => {
    await dataSource.undoLastMigration();
    await expect(dataSource.query("SELECT 1 FROM pending_deletions")).rejects.toMatchObject({
      code: "42P01",
    });
    expect(await dataSource.query(EVENTS_KEY)).toEqual([{ found: 1 }]);
    await dataSource.runMigrations();
    expect(await dataSource.query("SELECT 1 FROM pending_deletions")).toEqual([]);
  });
});
