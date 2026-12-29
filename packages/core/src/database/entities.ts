import type { AgentProviderValue, AttachmentTypeValue } from "@jbwittner/shepod-common";
import { Check, Column, Entity, ForeignKey, Index, PrimaryColumn } from "typeorm";

import type { StoredContent } from "../conversations/event-content.ts";
import type { PackedConfiguration } from "./configuration-content.ts";

/** States of a turn, as the database stores them. */
export const TurnState = {
  queued: "queued",
  running: "running",
  completed: "completed",
  stopped: "stopped",
  failed: "failed",
  cancelled: "cancelled",
} as const;

/** The state of a turn. */
export type TurnStateValue = (typeof TurnState)[keyof typeof TurnState];

/** A conversation between the user and one agent. */
@Entity("conversations")
export class ConversationEntity {
  @PrimaryColumn("uuid", { primaryKeyConstraintName: "conversations_pkey" })
  id!: string;

  @Column("text")
  agent!: string;

  @Column("text")
  title!: string;

  /** Number of its last event: incremented in the transaction that writes an event. */
  @Column("integer", { name: "last_event_number" })
  lastEventNumber!: number;

  @Column("timestamptz", { name: "created_at" })
  createdAt!: Date;

  /** Date of its last event. */
  @Column("timestamptz", { name: "updated_at" })
  updatedAt!: Date;

  /** The model chosen with its last message; null for the agent's default. */
  @Column("text", { nullable: true })
  model!: string | null;

  /** Not a column: the turn that runs, when a query maps it. */
  runningTurn?: TurnEntity | null;
}

/** A message of the user and the agent's work on it; at most one runs per conversation. */
@Entity("turns")
@Check(
  "turns_state_check",
  "state IN ('queued', 'running', 'completed', 'stopped', 'failed', 'cancelled')",
)
@Index("turns_one_running", ["conversationId"], { unique: true, where: "state = 'running'" })
@Index("turns_message_key", ["conversationId", "messageNumber"], { unique: true })
export class TurnEntity {
  @PrimaryColumn("uuid", { primaryKeyConstraintName: "turns_pkey" })
  id!: string;

  @Column("uuid", { name: "conversation_id" })
  @ForeignKey(() => ConversationEntity, { name: "turns_conversation_id_fkey" })
  conversationId!: string;

  /** Number of the event that holds the user's message: it orders the turns. */
  @Column("integer", { name: "message_number" })
  messageNumber!: number;

  @Column("text")
  state!: TurnStateValue;

  /** The model chosen for this message; null for the agent's default. */
  @Column("text", { nullable: true })
  model!: string | null;

  /** The number its agent gave to the last of its events that is stored; 0 before the first one. */
  @Column("integer", { name: "last_sequence", default: 0 })
  lastSequence!: number;

  /** True once the user asked to stop it, even if its agent does not know yet. */
  @Column("boolean", { name: "stop_requested", default: false })
  isStopRequested!: boolean;

  /** The process of the agent that it was last given to; null before its start. */
  @Column("uuid", { name: "instance_id", nullable: true })
  instanceId!: string | null;

  /** When it was last given to its agent; null before its start. */
  @Column("timestamptz", { name: "started_at", nullable: true })
  startedAt!: Date | null;
}

/** One numbered event of a conversation, never changed once written. */
@Entity("events")
export class EventEntity {
  @PrimaryColumn("uuid", { name: "conversation_id", primaryKeyConstraintName: "events_pkey" })
  @ForeignKey(() => ConversationEntity, { name: "events_conversation_id_fkey" })
  conversationId!: string;

  @PrimaryColumn("integer", { primaryKeyConstraintName: "events_pkey" })
  number!: number;

  /** Without a foreign key, which would make the deletion of a turn read the whole table. */
  @Column("uuid", { name: "turn_id" })
  turnId!: string;

  @Column("timestamptz")
  at!: Date;

  /** json and not jsonb, which refuses the NUL characters and lone surrogates a text may hold. */
  @Column("json")
  content!: StoredContent;
}

/** A deleted conversation, until its agent confirms that nothing of it is left on its disk. */
@Entity("pending_deletions")
export class PendingDeletionEntity {
  @PrimaryColumn("uuid", {
    name: "conversation_id",
    primaryKeyConstraintName: "pending_deletions_pkey",
  })
  conversationId!: string;

  @Column("text")
  agent!: string;

  @Column("timestamptz", { name: "requested_at" })
  requestedAt!: Date;
}

/** The identifier of the only row of the configuration. */
export const CONFIGURATION_ID = 1;

/** The last version read in the configuration repository, errors included. */
@Entity("configuration")
@Check("configuration_single_row_check", "id = 1")
export class ConfigurationEntity {
  @PrimaryColumn("integer", { primaryKeyConstraintName: "configuration_pkey" })
  id!: number;

  @Column("text", { name: "repository_url" })
  url!: string;

  @Column("text", { name: "repository_branch" })
  branch!: string;

  @Column("timestamptz", { name: "read_at" })
  readAt!: Date;

  /** When the checks started to fail; null when the last one worked. */
  @Column("timestamptz", { name: "failing_since", nullable: true })
  failingSince!: Date | null;

  /** json and not jsonb, for the same reason as the events. */
  @Column("json")
  content!: PackedConfiguration;
}

/** The last reading of one window of the quotas, by one agent. */
@Entity("quotas")
export class QuotaEntity {
  @PrimaryColumn("text", { primaryKeyConstraintName: "quotas_pkey" })
  agent!: string;

  @PrimaryColumn("integer", { name: "window_minutes", primaryKeyConstraintName: "quotas_pkey" })
  minutes!: number;

  @Column("text")
  provider!: AgentProviderValue;

  /** The fingerprint of the account. */
  @Column("text")
  account!: string;

  @Column("double precision", { name: "used_percent" })
  usedPercent!: number;

  /** When the window starts again; null when the provider did not say it. */
  @Column("timestamptz", { name: "resets_at", nullable: true })
  resetsAt!: Date | null;

  @Column("timestamptz", { name: "read_at" })
  readAt!: Date;
}

/** A file attached to a message, or that waits for its message. */
@Entity("attachments")
@Index("attachments_conversation", ["conversationId"])
export class AttachmentEntity {
  @PrimaryColumn("uuid", { primaryKeyConstraintName: "attachments_pkey" })
  id!: string;

  /** Null until a message names it. */
  @Column("uuid", { name: "conversation_id", nullable: true })
  @ForeignKey(() => ConversationEntity, { name: "attachments_conversation_id_fkey" })
  conversationId!: string | null;

  @Column("text")
  name!: string;

  /** What its first bytes say. */
  @Column("text", { name: "media_type" })
  mediaType!: AttachmentTypeValue;

  @Column("integer")
  size!: number;

  /** The sides of an image; null when they are not known. */
  @Column("integer", { nullable: true })
  width!: number | null;

  @Column("integer", { nullable: true })
  height!: number | null;

  /** SHA-256 of the content. */
  @Column("text")
  digest!: string;

  @Column("timestamptz", { name: "created_at" })
  createdAt!: Date;

  /** Read only by the queries that ask for it. */
  @Column("bytea", { select: false })
  content!: Buffer;
}
