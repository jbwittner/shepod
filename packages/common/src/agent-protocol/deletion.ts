import { z } from "zod";

import { CHANGED_PATH_MAX_LENGTH, CHANGED_REPOSITORIES_MAX, ChangesFailure } from "./changes.ts";
import { MessageType } from "./message-type.ts";

/** How many of something would be lost. */
const LostCountSchema = z.number().int().nonnegative();

/** The core asks what the folder of a conversation holds that exists nowhere else. */
export const LossRequestSchema = z.strictObject({
  type: z.literal(MessageType.lossRequest),
  requestId: z.uuid(),
  conversationId: z.uuid(),
});

/** A Git repository found in the folder, and what would be lost with it. */
const LostRepositorySchema = z.strictObject({
  /** "" for the conversation's folder itself. */
  path: z.string().max(CHANGED_PATH_MAX_LENGTH),
  /** Absent when the repository could not be read: it is never taken for a clean one. */
  counts: z
    .strictObject({
      /** The files that differ from the last commit, new ones included, without the ignored ones. */
      uncommittedFiles: LostCountSchema,
      /** The commits that no branch of a remote had, as of the last fetch or push. */
      unpushedCommits: LostCountSchema,
      stashes: LostCountSchema,
    })
    .optional(),
});

/** What both contracts say of what a deletion would lose. */
export const LOSS_FIELDS: {
  repositories: z.ZodArray<typeof LostRepositorySchema>;
  omittedRepositories: z.ZodNumber;
  looseFiles: z.ZodNumber;
  isSearchCut: z.ZodBoolean;
} = {
  repositories: z.array(LostRepositorySchema).max(CHANGED_REPOSITORIES_MAX),
  /** How many repositories were left out of the list. */
  omittedRepositories: LostCountSchema,
  /** How many files are outside of any repository. */
  looseFiles: LostCountSchema,
  /** Whether a part of the folder could not be searched. */
  isSearchCut: z.boolean(),
};

/** Kinds of the results of a loss_request. */
export const LossResultKind = { loss: "loss", failed: "failed" } as const;

/** What the agent counted, or why it could not. */
const LossResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal(LossResultKind.loss), ...LOSS_FIELDS }),
  z.strictObject({ kind: z.literal(LossResultKind.failed), reason: z.enum(ChangesFailure) }),
]);

/** The agent's answer to the loss_request of this id. */
export const LossAnswerSchema = z.strictObject({
  type: z.literal(MessageType.lossAnswer),
  requestId: z.uuid(),
  result: LossResultSchema,
});

/** The core asks to delete the folder and the session of a conversation; sent again until it is done. */
export const ConversationDeleteSchema = z.strictObject({
  type: z.literal(MessageType.conversationDelete),
  conversationId: z.uuid(),
});

/** How a deletion ended: done when nothing is left, even if nothing was there. */
export const DeletionResult = { done: "done", failed: "failed" } as const;

/** The agent's answer to a conversation_delete; its own log says why one failed. */
export const ConversationDeletedSchema = z.strictObject({
  type: z.literal(MessageType.conversationDeleted),
  conversationId: z.uuid(),
  result: z.enum(DeletionResult),
});

export type LossRequest = z.infer<typeof LossRequestSchema>;
export type LostRepository = z.infer<typeof LostRepositorySchema>;
export type LossResult = z.infer<typeof LossResultSchema>;
export type LossAnswer = z.infer<typeof LossAnswerSchema>;
export type ConversationDelete = z.infer<typeof ConversationDeleteSchema>;
export type ConversationDeleted = z.infer<typeof ConversationDeletedSchema>;
