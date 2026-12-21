import type { AddressInfo } from "node:net";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { type AgentServer, createAgentServer } from "./agent-socket.ts";
import { AGENT_REGISTRY } from "./agents.controller.ts";
import type { CoreConfig } from "./config.ts";
import { CORE_CONFIG } from "./core-config.ts";
import { log } from "./log.ts";
import type { AgentRegistry } from "./registry.ts";

/** The agents' WebSocket on its own port, opened and closed with the application. */
@Injectable()
export class AgentSocketService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #agents: AgentServer;
  readonly #configuredPort: number;

  /** The agents' server of this registry, on the configured agent port. */
  constructor(
    @Inject(AGENT_REGISTRY) registry: AgentRegistry,
    @Inject(CORE_CONFIG) config: CoreConfig,
  ) {
    this.#agents = createAgentServer(registry);
    this.#configuredPort = config.agentPort;
  }

  /** The port the agents' server listens on; the configured one until it listens. */
  get port(): number {
    let port = this.#configuredPort;
    const address = this.#agents.server.address();
    const isListening = address !== null && typeof address === "object";
    if (isListening) {
      port = (address as AddressInfo).port;
    }
    return port;
  }

  /** Opens the agents' port before the HTTP server listens. */
  async onApplicationBootstrap(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#agents.server.listen(this.#configuredPort, resolve);
    });
    log("info", "agent port open", { port: this.port });
  }

  /** Tells every agent the core is going away, then closes the port. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.#agents.close();
  }
}
