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

describe("AddTurnResumption.down", () => {
  it("drops the columns, which up can create again", async () => {
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    for (const column of ["last_sequence", "stop_requested", "instance_id", "started_at"]) {
      await expect(dataSource.query(`SELECT ${column} FROM turns`)).rejects.toMatchObject({
        code: "42703",
      });
    }
    await dataSource.runMigrations();
    expect(await dataSource.query("SELECT last_sequence FROM turns")).toEqual([]);
  });
});
