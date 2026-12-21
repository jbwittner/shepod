import { ReadySchema } from "@jbwittner/shepod-front-api";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterEach, describe, expect, it } from "vitest";
import { ShutdownState } from "../../src/api/shutdown-state.ts";
import {
  closedPort,
  type RunningCore,
  startCore,
  startPostgres,
  waitForStatus,
} from "../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** Longest wait for the core to turn ready once Postgres answers. */
const READY_TIMEOUT_MS = 10_000;

/** Short retry delay, so that the core reconnects quickly in the tests. */
const TEST_RETRY_DELAY_MS = 200;

let core: RunningCore | undefined;
let postgres: StartedPostgreSqlContainer | undefined;

afterEach(async () => {
  await core?.close();
  core = undefined;
  await postgres?.stop();
  postgres = undefined;
});

describe("GET /readyz", () => {
  it("is ready while running with a reachable database", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/readyz`);
    expect(response.status).toBe(200);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "ready" });
  });

  it("answers 503 once shutdown starts", async () => {
    core = await startCore();
    core.app.get(ShutdownState).beforeApplicationShutdown();
    const response = await fetch(`${core.url}/readyz`);
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "shutting_down" });
  });

  it("answers 503 when the database does not answer", async () => {
    core = await startCore({ databaseHealth: { isReady: () => Promise.resolve(false) } });
    const response = await fetch(`${core.url}/readyz`);
    expect(response.status).toBe(503);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "database_unavailable" });
  });

  it("reports the shutdown without querying the database", async () => {
    let queries = 0;
    const isReady = (): Promise<boolean> => {
      queries += 1;
      return Promise.resolve(false);
    };
    core = await startCore({ databaseHealth: { isReady } });
    core.app.get(ShutdownState).beforeApplicationShutdown();
    const response = await fetch(`${core.url}/readyz`);
    expect(ReadySchema.parse(await response.json())).toEqual({ status: "shutting_down" });
    expect(queries).toBe(0);
  });

  it(
    "is ready once a real Postgres answers",
    async () => {
      postgres = await startPostgres();
      core = await startCore({
        databaseHealth: undefined,
        databaseUrl: postgres.getConnectionUri(),
        databaseRetryDelayMs: TEST_RETRY_DELAY_MS,
      });
      await waitForStatus(`${core.url}/readyz`, 200, READY_TIMEOUT_MS);
      const response = await fetch(`${core.url}/readyz`);
      expect(ReadySchema.parse(await response.json())).toEqual({ status: "ready" });
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );

  it(
    "turns ready when Postgres starts after the core",
    async () => {
      const port = await closedPort();
      const url = `postgres://test:test@127.0.0.1:${port}/test`;
      core = await startCore({
        databaseHealth: undefined,
        databaseUrl: url,
        databaseRetryDelayMs: TEST_RETRY_DELAY_MS,
      });
      const before = await fetch(`${core.url}/readyz`);
      expect(before.status).toBe(503);
      expect(ReadySchema.parse(await before.json())).toEqual({ status: "database_unavailable" });
      expect((await fetch(`${core.url}/livez`)).status).toBe(200);
      postgres = await startPostgres(port);
      await waitForStatus(`${core.url}/readyz`, 200, READY_TIMEOUT_MS);
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
