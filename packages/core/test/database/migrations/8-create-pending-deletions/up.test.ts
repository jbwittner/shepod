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

describe("CreatePendingDeletions.up", () => {
  it("keeps one deletion of each conversation, which no longer exists", async () => {
    const insert = (): Promise<unknown> =>
      dataSource.query(
        `INSERT INTO pending_deletions (conversation_id, agent, requested_at)
         VALUES ('7c9e6679-7425-40de-944b-e07fc1f90ae7', 'demo', now())`,
      );
    await insert();
    await expect(insert()).rejects.toMatchObject({ code: "23505" });
  });

  it("drops the foreign key from the events to their turn", async () => {
    expect(await dataSource.query(EVENTS_KEY)).toEqual([]);
  });
});
