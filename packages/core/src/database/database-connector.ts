import { setTimeout as sleep } from "node:timers/promises";

import { log } from "@jbwittner/shepod-common";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { DataSource } from "typeorm";

/** Injection token of the delay between two connection attempts, in milliseconds. */
export const DATABASE_RETRY_DELAY = Symbol("DatabaseRetryDelay");

/** Delay between two connection attempts in production. */
export const DATABASE_RETRY_DELAY_MS = 5000;

/**
 * Connects TypeORM to Postgres in the background, retrying until it succeeds, so that the core
 * starts and answers /livez while Postgres is down. TypeORM's own startup connection would exit.
 */
@Injectable()
export class DatabaseConnector implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #dataSource: DataSource;
  readonly #retryDelayMs: number;
  readonly #stop = new AbortController();
  #connecting: Promise<void> = Promise.resolve();

  /** A connector for this data source, retrying after this delay. */
  constructor(dataSource: DataSource, @Inject(DATABASE_RETRY_DELAY) retryDelayMs: number) {
    this.#dataSource = dataSource;
    this.#retryDelayMs = retryDelayMs;
  }

  /** Starts connecting without waiting: the application finishes starting meanwhile. */
  onApplicationBootstrap(): void {
    this.#connecting = this.#connectUntilReady();
  }

  /** Stops the retries, waits for the attempt in progress, and closes the connection if open. */
  async beforeApplicationShutdown(): Promise<void> {
    this.#stop.abort();
    await this.#connecting;
    if (this.#dataSource.isInitialized) {
      await this.#dataSource.destroy();
    }
  }

  /** Tries to connect until it succeeds or shutdown starts; never throws. */
  async #connectUntilReady(): Promise<void> {
    while (!this.#dataSource.isInitialized && !this.#stop.signal.aborted) {
      try {
        await this.#dataSource.initialize();
        log("info", "database connected");
      } catch (error: unknown) {
        // Only the code: a message could quote the URL, which holds the password.
        log("warn", "database connection failed", { code: errorCode(error) });
        await sleep(this.#retryDelayMs, undefined, { signal: this.#stop.signal }).catch(() => {});
      }
    }
  }
}

/** The code of a Postgres or network error (28P01, ECONNREFUSED…); "unknown" when it has none. */
function errorCode(error: unknown): string {
  let code = "unknown";
  const hasCode = typeof error === "object" && error !== null && "code" in error;
  if (hasCode) {
    code = String(error.code);
  }
  return code;
}
