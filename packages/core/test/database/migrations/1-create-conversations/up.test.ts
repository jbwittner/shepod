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

describe("CreateConversations.up", () => {
  it("creates the tables", async () => {
    expect(await tables()).toEqual([
      { tablename: "attachments" },
      { tablename: "configuration" },
      { tablename: "conversations" },
      { tablename: "events" },
      { tablename: "pending_deletions" },
      { tablename: "quotas" },
      { tablename: "turns" },
    ]);
  });

  it("creates exactly what the entities describe", async () => {
    const differences = await dataSource.driver.createSchemaBuilder().log();
    expect(differences.upQueries.map((query) => query.query)).toEqual([]);
  });

  it("runs once: a second connection finds nothing to do", async () => {
    expect(await dataSource.runMigrations()).toEqual([]);
  });

  it("refuses a second running turn in a conversation", async () => {
    await dataSource.query(
      `INSERT INTO conversations (id, agent, title, last_event_number, created_at, updated_at)
       VALUES ('7c9e6679-7425-40de-944b-e07fc1f90ae7', 'demo', 'Hello', 2, now(), now())`,
    );
    const insertRunning = (number: number): Promise<unknown> =>
      dataSource.query(
        `INSERT INTO turns (id, conversation_id, message_number, state)
         VALUES (gen_random_uuid(), '7c9e6679-7425-40de-944b-e07fc1f90ae7', $1, 'running')`,
        [number],
      );
    await insertRunning(1);
    await expect(insertRunning(2)).rejects.toMatchObject({ code: "23505" });
  });
});
