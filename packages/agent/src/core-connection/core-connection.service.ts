import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";

import { AGENT_OPTIONS, type AgentModuleOptions } from "../config/agent-options.ts";

/** The connection to the core, opened and closed with the application. */
@Injectable()
export class CoreConnectionService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #connection: AgentModuleOptions["connection"];

  /** A service driving the connection of these options; it does nothing without one. */
  constructor(@Inject(AGENT_OPTIONS) options: Pick<AgentModuleOptions, "connection">) {
    this.#connection = options.connection;
  }

  /** Opens the connection, which then reconnects by itself until shutdown. */
  onApplicationBootstrap(): void {
    if (this.#connection !== undefined) {
      this.#connection.start();
    }
  }

  /** Closes the connection, telling the core the agent is going away. */
  beforeApplicationShutdown(): void {
    if (this.#connection !== undefined) {
      this.#connection.stop();
    }
  }
}
