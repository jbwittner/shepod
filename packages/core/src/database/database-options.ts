import { AbstractLogger, type DataSourceOptions } from "typeorm";

import { ConversationEntity, EventEntity, TurnEntity } from "./entities.ts";
import { CreateConversations } from "./migrations/1-create-conversations.ts";
import { DATABASE_CHECK_TIMEOUT_MS } from "./terminus-database-health.ts";

/**
 * Keeps TypeORM quiet: it prints failed migrations even with its logs off, and an error can quote
 * a query or a value. The core logs the error codes itself.
 */
class SilentLogger extends AbstractLogger {
  /** Writes nothing. */
  protected override writeLog(): void {}
}

/** TypeORM's options for this Postgres URL, the same for the core and its tests. */
export function databaseOptions(url: string): DataSourceOptions {
  return {
    type: "postgres",
    url,
    // Schema changes come from migrations, never from synchronize.
    synchronize: false,
    // Classes and not file patterns: the same list works from src/ and from dist/.
    entities: [ConversationEntity, TurnEntity, EventEntity],
    migrations: [CreateConversations],
    migrationsRun: true,
    logger: new SilentLogger(),
    // A connection attempt that hangs fails in time, so that retries and shutdown go on.
    extra: { connectionTimeoutMillis: DATABASE_CHECK_TIMEOUT_MS },
  };
}
