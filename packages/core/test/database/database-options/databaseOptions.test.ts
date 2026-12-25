import { DataSource } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { databaseOptions } from "../../../src/database/database-options.ts";
import { startPostgres } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("databaseOptions", () => {
  it("says how many connections the core may open, instead of the driver's default", () => {
    expect(databaseOptions("postgres://unused")).toMatchObject({ extra: { max: 20 } });
  });

  it(
    "lets TypeORM print nothing, even when a query or a migration fails",
    async () => {
      const postgres = await startPostgres();
      const outputs = [
        vi.spyOn(console, "log"),
        vi.spyOn(console, "info"),
        vi.spyOn(console, "warn"),
        vi.spyOn(console, "error"),
        vi.spyOn(process.stdout, "write"),
        vi.spyOn(process.stderr, "write"),
      ];
      const setup = new DataSource({ type: "postgres", url: postgres.getConnectionUri() });
      await setup.initialize();
      await setup.query("CREATE TABLE events (id integer)");
      await setup.destroy();
      const dataSource = new DataSource(databaseOptions(postgres.getConnectionUri()));
      await expect(dataSource.initialize()).rejects.toMatchObject({ code: "42P07" });
      const calls = outputs.flatMap((output) => output.mock.calls);
      await postgres.stop();
      expect(calls).toEqual([]);
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );

  it(
    "makes the server free what a lost connection holds",
    async () => {
      const postgres = await startPostgres();
      const dataSource = new DataSource(databaseOptions(postgres.getConnectionUri()));
      await dataSource.initialize();
      const abandoned = dataSource.createQueryRunner();
      await abandoned.startTransaction();
      await abandoned.query("LOCK TABLE turns");
      const waiting = dataSource.query("SELECT count(*) FROM turns");
      await expect(waiting).rejects.toMatchObject({ code: "55P03" });
      await vi.waitFor(() => dataSource.query("SELECT count(*) FROM turns"), { timeout: 10_000 });
      await dataSource.destroy();
      await postgres.stop();
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
