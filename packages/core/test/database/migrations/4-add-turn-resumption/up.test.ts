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

describe("AddTurnResumption.up", () => {
  it("keeps what is stored, without a number, a stop nor a process", async () => {
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    const id = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    await dataSource.query(
      `INSERT INTO conversations (id, agent, title, last_event_number, created_at, updated_at)
       VALUES ($1, 'demo', 'Hello', 1, now(), now())`,
      [id],
    );
    await dataSource.query(
      "INSERT INTO turns (id, conversation_id, message_number, state) VALUES ($1, $1, 1, 'completed')",
      [id],
    );
    await dataSource.runMigrations();
    expect(
      await dataSource.query(
        "SELECT last_sequence, stop_requested, instance_id, started_at FROM turns",
      ),
    ).toEqual([{ last_sequence: 0, stop_requested: false, instance_id: null, started_at: null }]);
  });
});
