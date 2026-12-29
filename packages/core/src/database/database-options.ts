import { AbstractLogger, type DataSourceOptions } from "typeorm";

import {
  AttachmentEntity,
  ConfigurationEntity,
  ConversationEntity,
  EventEntity,
  PendingDeletionEntity,
  QuotaEntity,
  TurnEntity,
} from "./entities.ts";
import { CreateConversations } from "./migrations/1-create-conversations.ts";
import { CreateConfiguration } from "./migrations/2-create-configuration.ts";
import { AddModels } from "./migrations/3-add-models.ts";
import { AddTurnResumption } from "./migrations/4-add-turn-resumption.ts";
import { CreateQuotas } from "./migrations/5-create-quotas.ts";
import { AddCancelledTurns } from "./migrations/6-add-cancelled-turns.ts";
import { CreateAttachments } from "./migrations/7-create-attachments.ts";
import { CreatePendingDeletions } from "./migrations/8-create-pending-deletions.ts";
import { DATABASE_CHECK_TIMEOUT_MS } from "./terminus-database-health.ts";

/**
 * Keeps TypeORM quiet: it prints failed migrations even with its logs off, and an error can quote
 * a query or a value. The core logs the error codes itself.
 */
class SilentLogger extends AbstractLogger {
  /** Writes nothing. */
  protected override writeLog(): void {}
}

/**
 * Longest wait of the core for the answer to one query, in milliseconds. A migration's queries obey
 * it too: one that needs longer must come with a change of these limits.
 */
const QUERY_TIMEOUT_MS = 5000;

/**
 * Most connections of the core to Postgres, which allows 100 by default. A write takes one for a few
 * milliseconds: the conversations that write at the same moment share them.
 */
const POOL_SIZE = 20;

/**
 * Limits kept by the server itself, for the connections the core gave up without the server knowing:
 * they stop holding a conversation's lock. The first two are shorter than the core's own limit.
 */
const SERVER_LIMITS_MS = {
  lock_timeout: 3000,
  statement_timeout: 4000,
  idle_in_transaction_session_timeout: 5000,
};

/** TypeORM's options for this Postgres URL, the same for the core and its tests. */
export function databaseOptions(url: string): DataSourceOptions {
  return {
    type: "postgres",
    url,
    // Schema changes come from migrations, never from synchronize.
    synchronize: false,
    // Classes and not file patterns: the same list works from src/ and from dist/.
    entities: [
      ConversationEntity,
      TurnEntity,
      EventEntity,
      ConfigurationEntity,
      QuotaEntity,
      AttachmentEntity,
      PendingDeletionEntity,
    ],
    migrations: [
      CreateConversations,
      CreateConfiguration,
      AddModels,
      AddTurnResumption,
      CreateQuotas,
      AddCancelledTurns,
      CreateAttachments,
      CreatePendingDeletions,
    ],
    migrationsRun: true,
    logger: new SilentLogger(),
    // A connection attempt that hangs fails in time, so that retries and shutdown go on.
    // A query that hangs fails too: without it, connecting to a silent database would never end.
    extra: {
      max: POOL_SIZE,
      connectionTimeoutMillis: DATABASE_CHECK_TIMEOUT_MS,
      query_timeout: QUERY_TIMEOUT_MS,
      ...SERVER_LIMITS_MS,
    },
  };
}
