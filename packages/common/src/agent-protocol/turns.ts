import { z } from "zod";

import { TurnAttachmentsSchema } from "./attachments.ts";
import { CommandEndSchema, CommandStartSchema } from "./command-details.ts";
import { MessageTextSchema } from "./message-text.ts";
import { MessageType } from "./message-type.ts";
import { DigestSchema, MODEL_NAME_MAX_LENGTH, ModelNameSchema } from "./profile.ts";
import { QUESTION_ASKED_FIELDS, QUESTION_CLOSED_FIELDS } from "./questions.ts";

/** Longest text of one event. */
export const EVENT_TEXT_MAX_LENGTH = 16_000;

/** Longest identifier a driver gives to one use of a tool. */
export const TOOL_USE_ID_MAX_LENGTH = 128;

/** Longest name of a tool. */
export const TOOL_NAME_MAX_LENGTH = 128;

/** Longest summary of what a tool was asked to do. */
export const TOOL_SUMMARY_MAX_LENGTH = 200;

/** Longest explanation of a failed turn. */
export const FAILURE_MESSAGE_MAX_LENGTH = 2_000;

/** Most turns that a hello or a welcome names. */
export const RESUMED_TURNS_MAX = 1_000;

/** How long the core and the agent keep their turns while the other one is away. */
export const TURNS_RESUME_TIMEOUT_MS = 15 * 60_000;

/** A piece of the agent's answer: spaces and line breaks alone are part of it. */
export const EventTextSchema = z.string().max(EVENT_TEXT_MAX_LENGTH);

/** Why a turn failed, in words for the user. */
export const FailureMessageSchema = z.string().max(FAILURE_MESSAGE_MAX_LENGTH);

/** The identifier a driver gives to one use of a tool. */
const ToolUseIdSchema = z.string().min(1).max(TOOL_USE_ID_MAX_LENGTH);

/** What both contracts say when a tool starts. */
export const TOOL_STARTED_FIELDS: {
  toolUseId: z.ZodString;
  name: z.ZodString;
  summary: z.ZodString;
  parentToolUseId: z.ZodOptional<z.ZodString>;
} = {
  toolUseId: ToolUseIdSchema,
  name: z.string().min(1).max(TOOL_NAME_MAX_LENGTH),
  summary: z.string().max(TOOL_SUMMARY_MAX_LENGTH),
  /** For the step of a sub-agent only: the tool that shows this sub-agent. */
  parentToolUseId: ToolUseIdSchema.optional(),
};

/** What both contracts say when a tool ends. */
export const TOOL_FINISHED_FIELDS: {
  toolUseId: z.ZodString;
  isError: z.ZodBoolean;
  parentToolUseId: z.ZodOptional<z.ZodString>;
  omittedSteps: z.ZodOptional<z.ZodNumber>;
} = {
  toolUseId: ToolUseIdSchema,
  isError: z.boolean(),
  /** For the step of a sub-agent only, as at its start. */
  parentToolUseId: ToolUseIdSchema.optional(),
  /** For a sub-agent that made too many steps: how many of them were left out. */
  omittedSteps: z.number().int().positive().optional(),
};

/** Most steps that an agent keeps of one of its sub-agents: its messages, and its tools. */
export const SUBAGENT_STEPS_MAX = 200;

/** What both contracts say of a text of a sub-agent: a whole message, or the task it was given. */
export const SUBAGENT_TEXT_FIELDS: {
  parentToolUseId: z.ZodString;
  text: z.ZodString;
  isTask: z.ZodBoolean;
} = {
  /** The tool that shows this sub-agent. */
  parentToolUseId: ToolUseIdSchema,
  text: EventTextSchema,
  isTask: z.boolean(),
};

/** What both contracts say when a model starts to answer: its exact name. */
export const MODEL_USED_FIELDS: { model: z.ZodString } = {
  model: z.string().min(1).max(MODEL_NAME_MAX_LENGTH),
};

/** Kinds of the events an agent reports during a turn. */
export const AgentEventKind = {
  textDelta: "text_delta",
  toolStarted: "tool_started",
  toolFinished: "tool_finished",
  subagentText: "subagent_text",
  contextLost: "context_lost",
  /** The model that answers, once at the start of the turn, then each time it changes. */
  modelUsed: "model_used",
  questionAsked: "question_asked",
  questionClosed: "question_closed",
  completed: "completed",
  stopped: "stopped",
  failed: "failed",
} as const;

/** One thing that happened during a turn; a turn ends with exactly one final event. */
export const AgentEventSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal(AgentEventKind.textDelta), text: EventTextSchema }),
  z.strictObject({
    kind: z.literal(AgentEventKind.toolStarted),
    ...TOOL_STARTED_FIELDS,
    /** For a command only; a peer before version 7 refuses this field. */
    details: CommandStartSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal(AgentEventKind.toolFinished),
    ...TOOL_FINISHED_FIELDS,
    /** For a command only; a peer before version 7 refuses this field. */
    details: CommandEndSchema.optional(),
  }),
  z.strictObject({ kind: z.literal(AgentEventKind.subagentText), ...SUBAGENT_TEXT_FIELDS }),
  z.strictObject({ kind: z.literal(AgentEventKind.contextLost) }),
  z.strictObject({ kind: z.literal(AgentEventKind.modelUsed), ...MODEL_USED_FIELDS }),
  z.strictObject({ kind: z.literal(AgentEventKind.questionAsked), ...QUESTION_ASKED_FIELDS }),
  z.strictObject({ kind: z.literal(AgentEventKind.questionClosed), ...QUESTION_CLOSED_FIELDS }),
  z.strictObject({ kind: z.literal(AgentEventKind.completed) }),
  z.strictObject({ kind: z.literal(AgentEventKind.stopped) }),
  z.strictObject({ kind: z.literal(AgentEventKind.failed), message: FailureMessageSchema }),
]);

export type AgentEvent = z.infer<typeof AgentEventSchema>;

/** True when this event ends its turn: completed, stopped or failed. */
export function isFinalEvent(event: AgentEvent): boolean {
  const isCompleted = event.kind === AgentEventKind.completed;
  const isStopped = event.kind === AgentEventKind.stopped;
  const isFailed = event.kind === AgentEventKind.failed;
  return isCompleted || isStopped || isFailed;
}

/** The same event without the details of its command, if it had any. */
export function withoutDetails(event: AgentEvent): AgentEvent {
  let light = event;
  if (event.kind === AgentEventKind.toolStarted) {
    const started = { ...event };
    delete started.details;
    light = started;
  } else if (event.kind === AgentEventKind.toolFinished) {
    const finished = { ...event };
    delete finished.details;
    light = finished;
  }
  return light;
}

/** The core asks an agent to run a turn. */
export const TurnStartSchema = z.strictObject({
  type: z.literal(MessageType.turnStart),
  /** Also names the conversation's folder on the agent, hence a UUID. */
  conversationId: z.uuid(),
  turnId: z.uuid(),
  text: MessageTextSchema,
  /** True when an earlier turn completed, so the agent should still remember it. */
  hasHistory: z.boolean(),
  /** The configuration sent before, set when the core has a repository. */
  configurationId: DigestSchema.optional(),
  /** The model chosen for this message; an agent before version 5 refuses this field. */
  model: ModelNameSchema.optional(),
  /** The files attached to the message; left out without any, since an older agent refuses this field. */
  attachments: TurnAttachmentsSchema.optional(),
});

/** The core asks an agent to stop a turn. */
export const TurnStopSchema = z.strictObject({
  type: z.literal(MessageType.turnStop),
  turnId: z.uuid(),
});

/** An agent reports what happened during a turn. */
export const TurnEventSchema = z.strictObject({
  type: z.literal(MessageType.turnEvent),
  turnId: z.uuid(),
  /** 1 for the first event of the turn, then one more for each. */
  sequence: z.number().int().positive(),
  event: AgentEventSchema,
});

/** The core has settled the events of a turn up to this number: the agent no longer keeps them. */
export const TurnAckSchema = z.strictObject({
  type: z.literal(MessageType.turnAck),
  turnId: z.uuid(),
  sequence: TurnEventSchema.shape.sequence,
});

/** The turns an agent still holds: those it runs, and those whose events are not all settled. */
export const HeldTurnsSchema = z.array(z.uuid()).max(RESUMED_TURNS_MAX);

/** The turns that go on after a connection, each with its last event settled, 0 for none. */
export const ResumedTurnsSchema = z
  .array(z.strictObject({ turnId: z.uuid(), sequence: z.number().int().nonnegative() }))
  .max(RESUMED_TURNS_MAX);

export type TurnStart = z.infer<typeof TurnStartSchema>;

export type TurnStop = z.infer<typeof TurnStopSchema>;
export type TurnEvent = z.infer<typeof TurnEventSchema>;
export type TurnAck = z.infer<typeof TurnAckSchema>;

/** A turn that goes on after a connection, with its last event settled. */
export type ResumedTurn = z.infer<typeof ResumedTurnsSchema>[number];
