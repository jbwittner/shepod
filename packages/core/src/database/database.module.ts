import { type DynamicModule, Module } from "@nestjs/common";
import { TerminusModule } from "@nestjs/terminus";
import { TypeOrmModule } from "@nestjs/typeorm";

import { QuotaStore } from "../agents/quota-store.ts";
import { AttachmentStore } from "../attachments/attachment-store.ts";
import { ConfigurationStore } from "../configuration/configuration-store.ts";
import { ConversationStore } from "../conversations/conversation-store.ts";
import { DATABASE_RETRY_DELAY, DatabaseConnector } from "./database-connector.ts";
import { DatabaseHealth } from "./database-health.ts";
import { databaseOptions } from "./database-options.ts";
import { TerminusDatabaseHealth } from "./terminus-database-health.ts";
import { TypeormAttachmentStore } from "./typeorm-attachment-store.ts";
import { TypeormConfigurationStore } from "./typeorm-configuration-store.ts";
import { TypeormConversationStore } from "./typeorm-conversation-store.ts";
import { TypeormQuotaStore } from "./typeorm-quota-store.ts";

/** What the database module is built from. */
export type DatabaseModuleOptions = {
  /** The Postgres URL, password included, read from SHEPOD_DATABASE_URL. */
  url: string;
  /** Delay between two connection attempts, in milliseconds. */
  retryDelayMs: number;
};

/** Postgres through TypeORM, connected in the background: the conversations, the configuration, the quotas, the attached files, and its health for /readyz. */
@Module({})
export class DatabaseModule {
  /** The module for this URL; it exports DatabaseHealth and the stores. */
  static register(options: DatabaseModuleOptions): DynamicModule {
    return {
      module: DatabaseModule,
      imports: [
        // DatabaseConnector connects in the background, so that startup never waits for Postgres.
        TypeOrmModule.forRoot({ ...databaseOptions(options.url), manualInitialization: true }),
        TerminusModule,
      ],
      providers: [
        { provide: DATABASE_RETRY_DELAY, useValue: options.retryDelayMs },
        DatabaseConnector,
        TypeormConversationStore,
        { provide: ConversationStore, useExisting: TypeormConversationStore },
        { provide: ConfigurationStore, useClass: TypeormConfigurationStore },
        { provide: QuotaStore, useClass: TypeormQuotaStore },
        { provide: AttachmentStore, useClass: TypeormAttachmentStore },
        { provide: DatabaseHealth, useClass: TerminusDatabaseHealth },
      ],
      exports: [DatabaseHealth, ConversationStore, ConfigurationStore, QuotaStore, AttachmentStore],
    };
  }
}
