import { setTimeout as sleep } from "node:timers/promises";

import { log } from "@jbwittner/shepod-common";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { DataSource } from "typeorm";

import { errorCode } from "./error-code.ts";
import { TypeormConversationStore } from "./typeorm-conversation-store.ts";

/** Injection token of the delay between two connection attempts, in milliseconds. */
export const DATABASE_RETRY_DELAY = Symbol("DatabaseRetryDelay");

/** Delay between two connection attempts in production. */
export const DATABASE_RETRY_DELAY_MS = 5000;

/** Why the turns that a previous run left unfinished failed. */
const CORE_RESTARTED_MESSAGE = "The core restarted, turn lost.";

/**
 * Connects TypeORM to Postgres in the background, retrying until it succeeds, so that the core
 * starts and answers /livez while Postgres is down. TypeORM's own startup connection would exit.
 * Once connected, it opens the store, which first fails the turns of the previous run.
 */
@Injectable()
export class DatabaseConnector implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #dataSource: DataSource;
  readonly #store: TypeormConversationStore;
  readonly #retryDelayMs: number;
  readonly #stop = new AbortController();
  #connecting: Promise<void> = Promise.resolve();

  /** A connector for this data source and the store on it, retrying after this delay. */
  constructor(
    dataSource: DataSource,
    store: TypeormConversationStore,
    @Inject(DATABASE_RETRY_DELAY) retryDelayMs: number,
  ) {
    this.#dataSource = dataSource;
    this.#store = store;
    this.#retryDelayMs = retryDelayMs;
  }

  /** Starts connecting without waiting: the application finishes starting meanwhile. */
  onApplicationBootstrap(): void {
    this.#connecting = this.#connectUntilReady();
  }

  /** Stops the retries, waits for the attempt in progress, and closes the store and the connection. */
  async beforeApplicationShutdown(): Promise<void> {
    this.#stop.abort();
    await this.#connecting;
    this.#store.close();
    await this.#disconnect();
  }

  /** Closes the connection if it is open, so that /readyz says not ready while the store is closed. */
  async #disconnect(): Promise<void> {
    if (this.#dataSource.isInitialized) {
      await this.#dataSource.destroy();
    }
  }

  /** Tries to connect and to open the store until both succeed or shutdown starts; never throws. */
  async #connectUntilReady(): Promise<void> {
    let isReady = false;
    while (!isReady && !this.#stop.signal.aborted) {
      try {
        await this.#dataSource.initialize();
        await this.#store.open(CORE_RESTARTED_MESSAGE);
        isReady = true;
        log("info", "database connected");
      } catch (error: unknown) {
        // Only the code: a message could quote the URL, which holds the password.
        log("warn", "database connection failed", { code: errorCode(error) });
        // Nothing may end this loop but success and shutdown.
        await this.#disconnect().catch(() => {});
        await sleep(this.#retryDelayMs, undefined, { signal: this.#stop.signal }).catch(() => {});
      }
    }
  }
}
