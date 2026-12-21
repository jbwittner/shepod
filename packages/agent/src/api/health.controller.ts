import {
  type AgentLive,
  AgentPath,
  type AgentReady,
  LiveStatus,
  ReadinessStatus,
} from "@jbwittner/shepod-agent-protocol";
import { Controller, Get, Inject, Res } from "@nestjs/common";
import { HttpStatus } from "../common/http-status.ts";
import { AGENT_OPTIONS, type AgentModuleOptions } from "../config/agent-options.ts";

/** The part of Express' response a route needs to set its status and still return its body. */
type StatusSetter = { status(code: number): unknown };

/** The agent's health probes, used by Kubernetes, Compose and systemd. */
@Controller()
export class HealthController {
  readonly #missing: () => string[];

  /** Probes reading what the agent misses through these options. */
  constructor(@Inject(AGENT_OPTIONS) options: Pick<AgentModuleOptions, "missing">) {
    this.#missing = options.missing;
  }

  /** Always ok while the process answers: depends neither on the WebSocket nor on the core. */
  @Get(AgentPath.livez)
  livez(): AgentLive {
    return { status: LiveStatus.ok };
  }

  /** Ready when nothing is missing; 503 with the names of what is missing otherwise. */
  @Get(AgentPath.readyz)
  readyz(@Res({ passthrough: true }) response: StatusSetter): AgentReady {
    let body: AgentReady;
    const missing = this.#missing();
    if (missing.length === 0) {
      body = { status: ReadinessStatus.ready, missing };
    } else {
      body = { status: ReadinessStatus.notReady, missing };
      response.status(HttpStatus.serviceUnavailable);
    }
    return body;
  }
}
