import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { databaseOptions } from "../../../../src/database/database-options.ts";
import { startPostgres } from "../../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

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

/** The tables of the database, without TypeORM's own. */
async function tables(): Promise<unknown> {
  return dataSource.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'migrations' ORDER BY 1",
  );
}

describe("CreateConversations.down", () => {
  it("drops the tables, which up can create again", async () => {
    // The later migrations first: TypeORM undoes them one by one.
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    expect(await tables()).toEqual([]);
    await dataSource.runMigrations();
    expect(await tables()).toHaveLength(7);
  });
});
