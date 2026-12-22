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

describe("CreateConfiguration.up", () => {
  it("creates a table that holds one row at most", async () => {
    const insert = (id: number): Promise<unknown> =>
      dataSource.query(
        `INSERT INTO configuration (id, repository_url, repository_branch, read_at, content)
         VALUES ($1, 'https://git.example.test/', 'main', now(), '{}')`,
        [id],
      );
    await insert(1);
    await expect(insert(2)).rejects.toMatchObject({ code: "23514" });
  });
});
