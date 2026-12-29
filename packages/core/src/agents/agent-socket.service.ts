import { log } from "@jbwittner/shepod-common";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from "@nestjs/common";

import { AttachmentsService } from "../attachments/attachments.service.ts";
import type { CoreConfig } from "../config/config.ts";
import { CORE_CONFIG } from "../config/core-config.ts";
import { AgentChanges } from "./agent-changes.ts";
import { AgentDeletions } from "./agent-deletions.ts";
import { AgentQuotas } from "./agent-quotas.ts";
import { type AgentServer, createAgentServer } from "./agent-socket.ts";
import { AgentTurns } from "./agent-turns.ts";
import { AGENT_REGISTRY, type AgentRegistry } from "./registry.ts";

/** The agents' WebSocket on its own port, opened and closed with the application. */
@Injectable()
export class AgentSocketService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #agents: AgentServer;
  readonly #configuredPort: number;
  readonly #address: string | undefined;

  /** The agents' server of this registry, on the configured address and port. */
  constructor(
    @Inject(AGENT_REGISTRY) registry: AgentRegistry,
    @Inject(CORE_CONFIG) config: CoreConfig,
    turns: AgentTurns,
    changes: AgentChanges,
    quotas: AgentQuotas,
    attachments: AttachmentsService,
    deletions: AgentDeletions,
  ) {
    this.#agents = createAgentServer(registry, turns, changes, quotas, attachments, deletions);
    this.#configuredPort = config.agentPort;
    this.#address = config.agentAddress;
  }

  /** The port the agents' server listens on; the configured one until it listens. */
  get port(): number {
    let port = this.#configuredPort;
    const address = this.#agents.server.address();
    const isListening = address !== null && typeof address === "object";
    if (isListening) {
      port = address.port;
    }
    return port;
  }

  /** Opens the agents' port before the HTTP server listens; rejects when it cannot, as on a port in use. */
  async onApplicationBootstrap(): Promise<void> {
    const { server } = this.#agents;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      // Without an address, Node listens on every one.
      server.listen(this.#configuredPort, this.#address, () => {
        server.off("error", reject);
        resolve();
      });
    });
    log("info", "agent port open", { address: this.#address, port: this.port });
  }

  /** Tells every agent the core is going away, then closes the port. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.#agents.close();
  }
}
