import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { DataSource } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UnfinishedConversation } from "../../../src/conversations/conversation-store.ts";
import { DatabaseConnector } from "../../../src/database/database-connector.ts";
import { databaseOptions } from "../../../src/database/database-options.ts";
import { TypeormConversationStore } from "../../../src/database/typeorm-conversation-store.ts";
import { newConversation, startDatabaseProxy, startPostgres } from "../../helpers.ts";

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
      const dataSource = new DataSource(databaseOptions(postgres.getConnectionUri()));
      connector = new DatabaseConnector(
        dataSource,
        new TypeormConversationStore(dataSource),
        TEST_RETRY_DELAY_MS,
      );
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
      const dataSource = new DataSource(databaseOptions(url));
      connector = new DatabaseConnector(
        dataSource,
        new TypeormConversationStore(dataSource),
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

  it(
    "tells the turns of the previous run before the store accepts calls, and retries that recovery",
    async () => {
      postgres = await startPostgres();
      const output = vi.spyOn(console, "log").mockImplementation(() => {});
      const previousSource = new DataSource(databaseOptions(postgres.getConnectionUri()));
      await previousSource.initialize();
      const previousStore = new TypeormConversationStore(previousSource);
      await previousStore.open();
      const input = newConversation();
      await previousStore.create(input);
      await previousStore.startNextTurn(input.id);
      // Postgres answers, but the recovery fails until the table is back.
      await previousSource.query("ALTER TABLE turns RENAME TO turns_away");

      const dataSource = new DataSource(databaseOptions(postgres.getConnectionUri()));
      const store = new TypeormConversationStore(dataSource);
      const onOpen = vi.fn<(unfinished: UnfinishedConversation[]) => void>();
      store.onOpen(onOpen);
      const connections = vi.spyOn(dataSource, "initialize");
      connector = new DatabaseConnector(dataSource, store, TEST_RETRY_DELAY_MS);
      connector.onApplicationBootstrap();
      await eventually(() => connections.mock.calls.length > 1);
      await expect(store.find(input.id)).rejects.toMatchObject({ code: "not_connected" });
      const lines = output.mock.calls.map((call) => String(call[0]));
      expect(lines[0]).toContain('"code":"42P01"');
      expect(lines.join()).not.toContain('"msg":"database connected"');

      await previousSource.query("ALTER TABLE turns_away RENAME TO turns");
      await previousSource.destroy();
      await eventually(() => output.mock.calls.join().includes('"msg":"database connected"'));
      const turn = { turnId: input.turnId, lastSequence: 0, isStopRequested: false };
      const unfinished = [{ id: input.id, agent: input.agent, lastNumber: 2, running: turn }];
      expect(onOpen.mock.calls).toMatchObject([[unfinished]]);
      expect(await store.find(input.id)).toMatchObject({ state: "running" });
      expect(await store.eventsAfter(input.id, 2, 10)).toEqual([]);
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );

  it(
    "tries again when the database goes silent while it connects or recovers",
    async () => {
      postgres = await startPostgres();
      vi.spyOn(console, "log").mockImplementation(() => {});
      const proxy = await startDatabaseProxy(postgres.getConnectionUri());
      const dataSource = new DataSource(databaseOptions(proxy.url));
      const store = new TypeormConversationStore(dataSource);
      const open = store.open.bind(store);
      const opening = vi.spyOn(store, "open").mockImplementationOnce(() => {
        proxy.silence();
        return open();
      });
      const migrating = vi.spyOn(dataSource, "runMigrations").mockImplementationOnce(() => {
        proxy.silence();
        return dataSource.runMigrations();
      });
      connector = new DatabaseConnector(dataSource, store, TEST_RETRY_DELAY_MS);
      connector.onApplicationBootstrap();
      const connections = vi.spyOn(dataSource, "initialize");
      for (const step of [migrating, opening]) {
        await vi.waitFor(() => {
          expect(step).toHaveBeenCalled();
        }, 10_000);
        const attempts = connections.mock.calls.length;
        await vi.waitFor(() => {
          expect(connections.mock.calls.length).toBeGreaterThan(attempts);
        }, 20_000);
        proxy.restore();
      }
      await vi.waitFor(() => store.list(), 20_000);
      await connector.beforeApplicationShutdown();
      proxy.close();
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
