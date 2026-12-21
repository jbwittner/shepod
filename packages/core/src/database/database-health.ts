/**
 * Whether Postgres answers, for /readyz. An abstract class so that it can be an injection token:
 * the core provides the Terminus check, tests a fake.
 */
export abstract class DatabaseHealth {
  /** True when Postgres answers a simple query in time; false otherwise, never an error. */
  abstract isReady(): Promise<boolean>;
}
