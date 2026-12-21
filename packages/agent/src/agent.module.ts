import { type DynamicModule, Module } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { HealthController } from "./api/health.controller.ts";
import { StatusController } from "./api/status.controller.ts";
import { AGENT_OPTIONS, type AgentModuleOptions } from "./config/agent-options.ts";
import { CoreConnectionService } from "./core-connection/core-connection.service.ts";

export type { AgentModuleOptions } from "./config/agent-options.ts";

/** Express' header naming the framework, which tells an attacker nothing useful to the user. */
const POWERED_BY_SETTING = "x-powered-by";

/** Express' ETag on JSON answers: the API is not cached, and Hono sent none before NestJS. */
const ETAG_SETTING = "etag";

/** The agent's root module: its read-only HTTP API on port 8082, and its connection to the core. */
@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: Nest builds a dynamic module from a static method of its class.
export class AgentModule {
  /** The module for these options. */
  static register(options: AgentModuleOptions): DynamicModule {
    return {
      module: AgentModule,
      controllers: [HealthController, StatusController],
      providers: [{ provide: AGENT_OPTIONS, useValue: options }, CoreConnectionService],
    };
  }
}

/** Settings of the Express application that Nest does not take as options. */
export function prepareApp(app: NestExpressApplication): void {
  app.disable(POWERED_BY_SETTING);
  app.disable(ETAG_SETTING);
}
