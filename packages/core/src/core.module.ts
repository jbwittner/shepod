import type { IncomingMessage, ServerResponse } from "node:http";

import { CorePath, MESSAGE_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";
import { type DynamicModule, Module, type Provider } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ServeStaticModule } from "@nestjs/serve-static";

import { AgentChanges } from "./agents/agent-changes.ts";
import { AgentDeletions } from "./agents/agent-deletions.ts";
import { AgentQuotas } from "./agents/agent-quotas.ts";
import { AgentSocketService } from "./agents/agent-socket.service.ts";
import { AgentTurns } from "./agents/agent-turns.ts";
import { QuotaStore } from "./agents/quota-store.ts";
import { AGENT_REGISTRY, type AgentRegistry } from "./agents/registry.ts";
import { AgentsController } from "./api/agents.controller.ts";
import { ApiNotFoundController } from "./api/api-not-found.controller.ts";
import { AttachmentsController } from "./api/attachments.controller.ts";
import { BadRequestFilter } from "./api/bad-request.filter.ts";
import { ChangesController } from "./api/changes.controller.ts";
import { ConfigurationController } from "./api/configuration.controller.ts";
import { ConversationEventsController } from "./api/conversation-events.controller.ts";
import { ConversationsController } from "./api/conversations.controller.ts";
import { HealthController } from "./api/health.controller.ts";
import { QuotasController } from "./api/quotas.controller.ts";
import { FRONT_TOKEN, SessionController } from "./api/session.controller.ts";
import { SessionGuard } from "./api/session.guard.ts";
import { SessionCookies } from "./api/session-cookies.ts";
import { ShutdownState } from "./api/shutdown-state.ts";
import { SignInLimit } from "./api/sign-in-limit.ts";
import { AttachmentStore } from "./attachments/attachment-store.ts";
import { AttachmentsService } from "./attachments/attachments.service.ts";
import type { CoreConfig } from "./config/config.ts";
import { CORE_CONFIG } from "./config/core-config.ts";
import {
  ConfigurationService,
  type FollowedRepository,
} from "./configuration/configuration.service.ts";
import { ConfigurationStore } from "./configuration/configuration-store.ts";
import { GitRepository } from "./configuration/git-repository.ts";
import { ConversationStore } from "./conversations/conversation-store.ts";
import { ConversationsService } from "./conversations/conversations.service.ts";
import { EventStream } from "./conversations/event-stream.ts";
import { DatabaseModule } from "./database/database.module.ts";
import { DATABASE_RETRY_DELAY_MS } from "./database/database-connector.ts";
import { DatabaseHealth } from "./database/database-health.ts";

/** Express' header naming the framework, which tells an attacker nothing useful to the user. */
const POWERED_BY_SETTING = "x-powered-by";

/** Express' ETag on JSON answers: the API is not cached, and Hono sent none before NestJS. */
const ETAG_SETTING = "etag";

/**
 * Headers of every answer: no other site shows Shepod in a frame, no browser guesses the type of a file, and
 * no address of Shepod goes to the sites it links to. The rest of the policy is in index.html (vite.config.ts).
 */
const SECURITY_HEADERS = new Headers({
  "content-security-policy": "frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
});

/** API paths the static front end must never answer. */
const API_PATHS = "/api/{*path}";

/** Media type of the bodies the API reads. */
const JSON_MEDIA_TYPE = "application/json";

/** What separates a media type from its parameters, such as the charset. */
const MEDIA_TYPE_SEPARATOR = ";";

/** Longest form of one character of a message in JSON, in bytes: an escape such as \u001b. */
const ESCAPED_CHARACTER_BYTES = 6;

/** Room for the rest of a conversation's request, around the message. */
const REQUEST_ENVELOPE_BYTES = 1024;

/** Largest body of the conversations' routes: Express' 100 kB would refuse a long message full of escapes. */
const CONVERSATION_BODY_MAX_BYTES =
  MESSAGE_TEXT_MAX_LENGTH * ESCAPED_CHARACTER_BYTES + REQUEST_ENVELOPE_BYTES;

/** What the core's root module is built from: values, so that tests pass their own. */
export type CoreModuleOptions = {
  /** The configuration read from the environment. */
  config: CoreConfig;
  /** The agents the core knows, and those online. */
  registry: AgentRegistry;
  /** The token that signs the front end in, read from SHEPOD_FRONT_TOKEN. */
  frontToken: string;
  /** The Postgres URL, read from SHEPOD_DATABASE_URL. */
  databaseUrl: string;
  /** The token that reads the configuration repository; none for a public one. */
  repositoryToken?: string | undefined;
  /** Delay between two connection attempts; DATABASE_RETRY_DELAY_MS when not set. */
  databaseRetryDelayMs?: number | undefined;
  /** Tests only: a fake health, which replaces Postgres entirely; it needs the stores too. */
  databaseHealth?: DatabaseHealth | undefined;
  /** Tests only: the stores to use instead of Postgres. */
  conversationStore?: ConversationStore | undefined;
  configurationStore?: ConfigurationStore | undefined;
  quotaStore?: QuotaStore | undefined;
  attachmentStore?: AttachmentStore | undefined;
};

/** The core's root module: health probes, the session gate, the agents' API and WebSocket, Postgres and, when built, the front end. */
@Module({})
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
    const { configurationRepository } = options.config;
    let repository: FollowedRepository | undefined;
    if (configurationRepository !== undefined) {
      const token = options.repositoryToken;
      const source = new GitRepository({ ...configurationRepository, token });
      repository = { ...configurationRepository, source };
    }
    const providers: Provider[] = [
      ShutdownState,
      AgentSocketService,
      EventStream,
      {
        provide: ConfigurationService,
        useFactory: (store: ConfigurationStore): ConfigurationService =>
          new ConfigurationService(repository, store),
        inject: [ConfigurationStore],
      },
      {
        provide: AgentTurns,
        useFactory: (registry: AgentRegistry, configuration: ConfigurationService): AgentTurns =>
          new AgentTurns(registry, configuration),
        inject: [AGENT_REGISTRY, ConfigurationService],
      },
      {
        provide: AgentChanges,
        useFactory: (registry: AgentRegistry): AgentChanges => new AgentChanges(registry),
        inject: [AGENT_REGISTRY],
      },
      {
        provide: AgentDeletions,
        useFactory: (registry: AgentRegistry, store: ConversationStore): AgentDeletions =>
          new AgentDeletions(registry, store),
        inject: [AGENT_REGISTRY, ConversationStore],
      },
      {
        provide: AgentQuotas,
        useFactory: (registry: AgentRegistry, store: QuotaStore): AgentQuotas =>
          new AgentQuotas(registry, store),
        inject: [AGENT_REGISTRY, QuotaStore],
      },
      {
        provide: ConversationsService,
        useFactory: (
          store: ConversationStore,
          turns: AgentTurns,
          events: EventStream,
        ): ConversationsService => new ConversationsService(store, turns, events),
        inject: [ConversationStore, AgentTurns, EventStream],
      },
      {
        provide: AttachmentsService,
        useFactory: (
          store: AttachmentStore,
          conversations: ConversationStore,
        ): AttachmentsService => new AttachmentsService(store, conversations),
        inject: [AttachmentStore, ConversationStore],
      },
      { provide: CORE_CONFIG, useValue: options.config },
      { provide: AGENT_REGISTRY, useValue: options.registry },
      { provide: FRONT_TOKEN, useValue: options.frontToken },
      { provide: SessionCookies, useValue: new SessionCookies(options.frontToken) },
      { provide: SignInLimit, useValue: new SignInLimit() },
      // Every route goes through the session gate; only those marked @Public() are open without a session.
      { provide: APP_GUARD, useClass: SessionGuard },
      { provide: APP_FILTER, useClass: BadRequestFilter },
    ];
    if (options.databaseHealth === undefined) {
      const retryDelayMs = options.databaseRetryDelayMs ?? DATABASE_RETRY_DELAY_MS;
      imports.push(DatabaseModule.register({ url: options.databaseUrl, retryDelayMs }));
    } else {
      providers.push({ provide: DatabaseHealth, useValue: options.databaseHealth });
    }
    if (options.conversationStore !== undefined) {
      providers.push({ provide: ConversationStore, useValue: options.conversationStore });
    }
    if (options.configurationStore !== undefined) {
      providers.push({ provide: ConfigurationStore, useValue: options.configurationStore });
    }
    if (options.quotaStore !== undefined) {
      providers.push({ provide: QuotaStore, useValue: options.quotaStore });
    }
    if (options.attachmentStore !== undefined) {
      providers.push({ provide: AttachmentStore, useValue: options.attachmentStore });
    }
    return {
      module: CoreModule,
      imports,
      // The catch-all of the API comes last, after the routes it must not hide.
      controllers: [
        HealthController,
        SessionController,
        AgentsController,
        ConfigurationController,
        ChangesController,
        ConversationsController,
        ConversationEventsController,
        QuotasController,
        AttachmentsController,
        ApiNotFoundController,
      ],
      providers,
    };
  }
}

/** Settings of the Express application that Nest does not take as options. */
export function prepareApp(app: NestExpressApplication): void {
  app.disable(POWERED_BY_SETTING);
  app.disable(ETAG_SETTING);
  app.use(setSecurityHeaders);
  app.useBodyParser("json", { limit: CONVERSATION_BODY_MAX_BYTES, type: isConversationJson });
  // Nest adds no JSON parser once there is one: the other routes need theirs, with Express' limit.
  app.useBodyParser("json");
}

/** Opens the front end's port on its configured address, or on every one; rejects when it cannot. */
export async function listenForFront(
  app: NestExpressApplication,
  config: CoreConfig,
): Promise<void> {
  if (config.httpAddress === undefined) {
    await app.listen(config.httpPort);
  } else {
    await app.listen(config.httpPort, config.httpAddress);
  }
}

/** Puts the security headers on the answer, whoever gives it: the API, the event streams or the static files. */
function setSecurityHeaders(
  _request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
): void {
  response.setHeaders(SECURITY_HEADERS);
  next();
}

/** True when this request sends JSON to a route of the conversations. */
function isConversationJson(request: IncomingMessage): boolean {
  const isForConversations = request.url?.startsWith(CorePath.conversations) ?? false;
  const mediaType = (request.headers["content-type"] ?? "").split(MEDIA_TYPE_SEPARATOR)[0] ?? "";
  return isForConversations && mediaType.trim().toLowerCase() === JSON_MEDIA_TYPE;
}
