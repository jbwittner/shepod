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

describe("CreateQuotas.up", () => {
  it("keeps one reading of each window of an agent", async () => {
    const insert = (minutes: number): Promise<unknown> =>
      dataSource.query(
        `INSERT INTO quotas (agent, window_minutes, provider, account, used_percent, read_at)
         VALUES ('demo', $1, 'codex', 'a', 42.5, now())`,
        [minutes],
      );
    await insert(300);
    await insert(10_080);
    await expect(insert(300)).rejects.toMatchObject({ code: "23505" });
    expect(await dataSource.query("SELECT used_percent, resets_at FROM quotas")).toEqual([
      { used_percent: 42.5, resets_at: null },
      { used_percent: 42.5, resets_at: null },
    ]);
  });
});
