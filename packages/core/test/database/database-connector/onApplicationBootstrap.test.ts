import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { DataSource } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DatabaseConnector } from "../../../src/database/database-connector.ts";
import { startPostgres } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** Short retry delay, so that the test sees several attempts quickly. */
const TEST_RETRY_DELAY_MS = 100;

let postgres: StartedPostgreSqlContainer | undefined;
let connector: DatabaseConnector | undefined;

afterEach(async () => {
  await connector?.beforeApplicationShutdown();
  connector = undefined;
  await postgres?.stop();
  postgres = undefined;
  vi.restoreAllMocks();
});

/** Resolves once this condition holds, checking every 50 ms; throws after five seconds. */
async function eventually(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  if (!condition()) {
    throw new Error("condition never held");
  }
}

describe("DatabaseConnector.onApplicationBootstrap", () => {
  it(
    "connects to Postgres in the background",
    async () => {
      postgres = await startPostgres();
      const dataSource = new DataSource({ type: "postgres", url: postgres.getConnectionUri() });
      connector = new DatabaseConnector(dataSource, TEST_RETRY_DELAY_MS);
      connector.onApplicationBootstrap();
      await eventually(() => dataSource.isInitialized);
      expect(await dataSource.query("SELECT 1 AS one")).toEqual([{ one: 1 }]);
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );

  it(
    "logs the error code of a refused login, never the URL",
    async () => {
      postgres = await startPostgres();
      const output = vi.spyOn(console, "log").mockImplementation(() => {});
      const wrongPassword = "wrong-password-7c9e";
      const url = postgres.getConnectionUri().replace(/:[^:@/]+@/, `:${wrongPassword}@`);
      connector = new DatabaseConnector(
        new DataSource({ type: "postgres", url }),
        TEST_RETRY_DELAY_MS,
      );
      connector.onApplicationBootstrap();
      await eventually(() => output.mock.calls.length > 0);
      const lines = output.mock.calls.map((call) => String(call[0]));
      expect(lines[0]).toContain('"msg":"database connection failed"');
      expect(lines[0]).toContain('"code":"28P01"');
      for (const line of lines) {
        expect(line).not.toContain(wrongPassword);
      }
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
