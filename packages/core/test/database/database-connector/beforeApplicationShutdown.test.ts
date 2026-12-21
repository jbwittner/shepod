import { DataSource } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { DatabaseConnector } from "../../../src/database/database-connector.ts";
import { databaseOptions } from "../../../src/database/database-options.ts";
import { TypeormConversationStore } from "../../../src/database/typeorm-conversation-store.ts";
import { closedPort, startDatabaseProxy, startPostgres } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** Short retry delay, so that the test sees several attempts quickly. */
const TEST_RETRY_DELAY_MS = 50;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DatabaseConnector.beforeApplicationShutdown", () => {
  it("stops retrying once shutdown starts", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const port = await closedPort();
    const dataSource = new DataSource({
      type: "postgres",
      url: `postgres://u:p@127.0.0.1:${port}/db`,
    });
    const attempts = vi.spyOn(dataSource, "initialize");
    const connector = new DatabaseConnector(
      dataSource,
      new TypeormConversationStore(dataSource),
      TEST_RETRY_DELAY_MS,
    );
    connector.onApplicationBootstrap();
    await new Promise((resolve) => {
      setTimeout(resolve, TEST_RETRY_DELAY_MS * 4);
    });
    expect(attempts.mock.calls.length).toBeGreaterThan(1);
    await connector.beforeApplicationShutdown();
    const attemptsAtShutdown = attempts.mock.calls.length;
    await new Promise((resolve) => {
      setTimeout(resolve, TEST_RETRY_DELAY_MS * 4);
    });
    expect(attempts.mock.calls.length).toBe(attemptsAtShutdown);
  });

  it("closes the store with the connection", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const dataSource = new DataSource({ type: "postgres", url: "postgres://u:p@127.0.0.1:1/db" });
    const store = new TypeormConversationStore(dataSource);
    const close = vi.spyOn(store, "close");
    const connector = new DatabaseConnector(dataSource, store, TEST_RETRY_DELAY_MS);
    await connector.beforeApplicationShutdown();
    expect(close).toHaveBeenCalledOnce();
  });

  it(
    "ends in time while the database is silent",
    async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const postgres = await startPostgres();
      const proxy = await startDatabaseProxy(postgres.getConnectionUri());
      const dataSource = new DataSource(databaseOptions(proxy.url));
      const store = new TypeormConversationStore(dataSource);
      const connector = new DatabaseConnector(dataSource, store, TEST_RETRY_DELAY_MS);
      connector.onApplicationBootstrap();
      await vi.waitFor(() => store.list(), 10_000);
      proxy.silence();
      const pending = store.list().catch((error: unknown) => error);
      const start = Date.now();
      await connector.beforeApplicationShutdown();
      expect(await pending).toBeInstanceOf(StoreUnavailableError);
      expect(Date.now() - start).toBeLessThan(3_000);
      proxy.close();
      await postgres.stop();
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
