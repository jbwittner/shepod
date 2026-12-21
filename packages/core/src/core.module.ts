import { type DynamicModule, Module, type Provider } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ServeStaticModule } from "@nestjs/serve-static";
import { AgentSocketService } from "./agents/agent-socket.service.ts";
import { AGENT_REGISTRY, type AgentRegistry } from "./agents/registry.ts";
import { AgentsController } from "./api/agents.controller.ts";
import { ApiNotFoundController } from "./api/api-not-found.controller.ts";
import { HealthController } from "./api/health.controller.ts";
import { ShutdownState } from "./api/shutdown-state.ts";
import type { CoreConfig } from "./config/config.ts";
import { CORE_CONFIG } from "./config/core-config.ts";
import { DatabaseModule } from "./database/database.module.ts";
import { DATABASE_RETRY_DELAY_MS } from "./database/database-connector.ts";
import { DatabaseHealth } from "./database/database-health.ts";

/** Express' header naming the framework, which tells an attacker nothing useful to the user. */
const POWERED_BY_SETTING = "x-powered-by";

/** Express' ETag on JSON answers: the API is not cached, and Hono sent none before NestJS. */
const ETAG_SETTING = "etag";

/** API paths the static front end must never answer. */
const API_PATHS = "/api/{*path}";

/** What the core's root module is built from: values, so that tests pass their own. */
export type CoreModuleOptions = {
  /** The configuration read from the environment. */
  config: CoreConfig;
  /** The agents the core knows, and those online. */
  registry: AgentRegistry;
  /** The Postgres URL, read from the database_url secret. */
  databaseUrl: string;
  /** Delay between two connection attempts; DATABASE_RETRY_DELAY_MS when not set. */
  databaseRetryDelayMs?: number | undefined;
  /** Tests only: a fake health, which replaces Postgres entirely. */
  databaseHealth?: DatabaseHealth | undefined;
};

/** The core's root module: health probes, the agents' API and WebSocket, Postgres and, when built, the front end. */
@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: Nest builds a dynamic module from a static method of its class.
export class CoreModule {
  /** The module for these options; it serves the front end only when SHEPOD_STATIC_DIR is set. */
  static register(options: CoreModuleOptions): DynamicModule {
    const imports: DynamicModule[] = [];
    if (options.config.staticDir !== undefined) {
      // Unknown paths get index.html, so that the client-side router shows the page.
      imports.push(
        ServeStaticModule.forRoot({ rootPath: options.config.staticDir, exclude: [API_PATHS] }),
      );
    }
    const providers: Provider[] = [
      ShutdownState,
      AgentSocketService,
      { provide: CORE_CONFIG, useValue: options.config },
      { provide: AGENT_REGISTRY, useValue: options.registry },
    ];
    if (options.databaseHealth === undefined) {
      const retryDelayMs = options.databaseRetryDelayMs ?? DATABASE_RETRY_DELAY_MS;
      imports.push(DatabaseModule.register({ url: options.databaseUrl, retryDelayMs }));
    } else {
      providers.push({ provide: DatabaseHealth, useValue: options.databaseHealth });
    }
    return {
      module: CoreModule,
      imports,
      // The catch-all of the API comes last, after the routes it must not hide.
      controllers: [HealthController, AgentsController, ApiNotFoundController],
      providers,
    };
  }
}

/** Settings of the Express application that Nest does not take as options. */
export function prepareApp(app: NestExpressApplication): void {
  app.disable(POWERED_BY_SETTING);
  app.disable(ETAG_SETTING);
}
