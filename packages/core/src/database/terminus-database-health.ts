import { Injectable } from "@nestjs/common";
import { HealthIndicatorStatus, TypeOrmHealthIndicator } from "@nestjs/terminus";

import { DatabaseHealth } from "./database-health.ts";

/** Longest wait for Postgres to answer the readiness query: below the 3 s timeout of the healthchecks. */
export const DATABASE_CHECK_TIMEOUT_MS = 2000;

/** Key of the database in Terminus' result. */
const DATABASE_KEY = "database";

/** Postgres' health through Terminus' TypeORM ping check: a SELECT 1 on the data source. */
@Injectable()
export class TerminusDatabaseHealth extends DatabaseHealth {
  readonly #indicator: TypeOrmHealthIndicator;

  /** A health check through this Terminus indicator. */
  constructor(indicator: TypeOrmHealthIndicator) {
    super();
    this.#indicator = indicator;
  }

  /** True when Postgres answered within the timeout; false when it failed, was late or is not connected yet. */
  async isReady(): Promise<boolean> {
    const result = await this.#indicator.pingCheck(DATABASE_KEY, {
      // Moving to .withTimeout() waits for its own change, with a test of a database that hangs.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      timeout: DATABASE_CHECK_TIMEOUT_MS,
    });
    return result[DATABASE_KEY].status === HealthIndicatorStatus.UP;
  }
}
