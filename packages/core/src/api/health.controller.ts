import {
  CorePath,
  HttpStatus,
  type Live,
  LiveStatus,
  type Ready,
  ReadyStatus,
} from "@jbwittner/shepod-common";
import { Controller, Get, Res } from "@nestjs/common";

import { DatabaseHealth } from "../database/database-health.ts";
import { Public } from "./public.decorator.ts";
import { ShutdownState } from "./shutdown-state.ts";

/** The part of Express' response a route needs to set its status and still return its body. */
type StatusSetter = { status(code: number): unknown };

/** The core's health probes, used by Kubernetes, Compose and the front end; open, as probes send no cookie. */
@Public()
@Controller()
export class HealthController {
  readonly #shutdown: ShutdownState;
  readonly #database: DatabaseHealth;

  /** Probes reading the shutdown state and the database's health. */
  constructor(shutdown: ShutdownState, database: DatabaseHealth) {
    this.#shutdown = shutdown;
    this.#database = database;
  }

  /** Always ok while the process answers: depends on nothing, so a lost database never restarts the core. */
  @Get(CorePath.livez)
  livez(): Live {
    return { status: LiveStatus.ok };
  }

  /** Ready when Postgres answers; 503 during shutdown, without querying Postgres, or without Postgres. */
  @Get(CorePath.readyz)
  async readyz(@Res({ passthrough: true }) response: StatusSetter): Promise<Ready> {
    let body: Ready;
    const isShuttingDown = this.#shutdown.isShuttingDown;
    // The database is not queried during shutdown: the answer is 503 either way.
    let isDatabaseReady = false;
    if (!isShuttingDown) {
      isDatabaseReady = await this.#database.isReady();
    }
    if (isShuttingDown) {
      body = { status: ReadyStatus.shuttingDown };
      response.status(HttpStatus.serviceUnavailable);
    } else if (!isDatabaseReady) {
      body = { status: ReadyStatus.databaseUnavailable };
      response.status(HttpStatus.serviceUnavailable);
    } else {
      body = { status: ReadyStatus.ready };
    }
    return body;
  }
}
