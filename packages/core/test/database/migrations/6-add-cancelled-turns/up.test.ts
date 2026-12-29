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

describe("AddCancelledTurns.up", () => {
  it("keeps the turns that exist, and accepts a cancelled one", async () => {
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    const id = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const cancelledId = "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11";
    await dataSource.query(
      `INSERT INTO conversations (id, agent, title, last_event_number, created_at, updated_at)
       VALUES ($1, 'demo', 'Hello', 2, now(), now())`,
      [id],
    );
    /** Adds a turn of this state to the conversation. */
    const insert = (turnId: string, number: number, state: string): Promise<unknown> =>
      dataSource.query(
        "INSERT INTO turns (id, conversation_id, message_number, state) VALUES ($1, $2, $3, $4)",
        [turnId, id, number, state],
      );
    await insert(id, 1, "queued");
    await dataSource.runMigrations();
    await insert(cancelledId, 2, "cancelled");
    expect(await dataSource.query("SELECT id, state FROM turns ORDER BY message_number")).toEqual([
      { id, state: "queued" },
      { id: cancelledId, state: "cancelled" },
    ]);
    await expect(insert("9b2d7c1e-58f4-4a3b-8c6d-1e2f3a4b5c6d", 3, "lost")).rejects.toMatchObject({
      code: "23514",
    });
  });
});
