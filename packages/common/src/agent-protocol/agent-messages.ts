import { z } from "zod";

import { ChangesAnswerSchema } from "./changes.ts";
import { ConversationDeletedSchema, LossAnswerSchema } from "./deletion.ts";
import { MissingItemsSchema } from "./hello.ts";
import { MessageType } from "./message-type.ts";
import { Effort, ModelNameSchema } from "./profile.ts";
import { QuotaUpdateSchema } from "./quotas.ts";
import { TurnEventSchema } from "./turns.ts";

/** Most models an agent offers. */
export const AGENT_MODELS_MAX = 64;

/** A model an agent offers, with the efforts it takes. */
const AgentModelSchema = z.strictObject({
  name: ModelNameSchema,
  efforts: z.array(z.enum(Effort)).max(Object.keys(Effort).length),
});

/** An agent says again what it lacks, and what it offers, without a new connection. */
export const AgentUpdateSchema = z.strictObject({
  type: z.literal(MessageType.agentUpdate),
  missing: MissingItemsSchema,
  /** Absent when the list the agent gave before still holds. */
  models: z.array(AgentModelSchema).max(AGENT_MODELS_MAX).optional(),
});

/** Every message an agent sends after its hello. */
export const AgentMessageSchema = z.discriminatedUnion("type", [
  TurnEventSchema,
  AgentUpdateSchema,
  ChangesAnswerSchema,
  QuotaUpdateSchema,
  LossAnswerSchema,
  ConversationDeletedSchema,
]);

/** A model an agent offers, with the efforts it takes. */
export type AgentModel = z.infer<typeof AgentModelSchema>;
export type AgentUpdate = z.infer<typeof AgentUpdateSchema>;
export type AgentMessage = z.infer<typeof AgentMessageSchema>;
