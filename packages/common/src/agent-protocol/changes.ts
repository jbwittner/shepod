import { z } from "zod";

import { MessageType } from "./message-type.ts";

/** Most repositories of a conversation's folder that an answer lists. */
export const CHANGED_REPOSITORIES_MAX = 50;

/** Most changed files that an answer lists, for each repository and for all of them. */
export const CHANGED_FILES_MAX = 500;

/** Most files outside of any repository that an answer lists. */
export const LOOSE_FILES_MAX = 200;

/** Longest path in a list: a file with a longer one is counted as left out. */
export const CHANGED_PATH_MAX_LENGTH = 1024;

/** Longest name of a branch. */
export const CHANGED_BRANCH_MAX_LENGTH = 255;

/** Longest part of a diff that is given: even all escaped, it fits in one message. */
export const DIFF_TEXT_MAX_LENGTH = 100_000;

/** How a file changed; a renamed one is a deleted file and a new one. */
export const ChangeKind = { modified: "modified", added: "added", deleted: "deleted" } as const;

/** What the files of a repository are compared with. */
export const ComparedWith = {
  /** The commit where the branch left the one of origin. */
  origin: "origin",
  /** The last commit: the repository has no branch of origin. */
  lastCommit: "last_commit",
  /** The last commit too: no common commit was found with the branch of origin. */
  noCommonCommit: "no_common_commit",
  /** Nothing: there is no commit yet, so every file is new. */
  nothing: "nothing",
} as const;

/** Why an agent cannot give what was asked. */
export const ChangesFailure = {
  /** No repository of the folder has this path. */
  notFound: "not_found",
  noGit: "no_git",
  tooLong: "too_long",
  unreadable: "unreadable",
} as const;

/** A path inside a folder, with "/" between its parts. */
const PathSchema = z.string().max(CHANGED_PATH_MAX_LENGTH);

/** How many things were left out of a list. */
const OmittedSchema = z.number().int().nonnegative();

/** A file, and the repository that holds it: "" for the conversation's folder itself. */
export const ChangedFileNameSchema = z.strictObject({
  repository: PathSchema,
  path: PathSchema.min(1),
});

/** The core asks what changed in the folder of a conversation, or the diff of one file. */
export const ChangesRequestSchema = z.strictObject({
  type: z.literal(MessageType.changesRequest),
  requestId: z.uuid(),
  conversationId: z.uuid(),
  /** Absent to get the list of the changed files. */
  file: ChangedFileNameSchema.optional(),
});

/** A file that differs from what its repository is compared with. */
const ChangedFileSchema = z.strictObject({
  path: PathSchema.min(1),
  kind: z.enum(ChangeKind),
  /** Whether it also differs from the last commit. */
  isUncommitted: z.boolean(),
  /** Absent for a binary file, and for one too large to be compared. */
  lines: z
    .strictObject({
      added: z.number().int().nonnegative(),
      deleted: z.number().int().nonnegative(),
    })
    .optional(),
});

/** A Git repository found in the folder. */
const ChangedRepositorySchema = z.strictObject({
  /** "" for the conversation's folder itself. */
  path: PathSchema,
  /** Absent when no branch is checked out. */
  branch: z.string().max(CHANGED_BRANCH_MAX_LENGTH).optional(),
  /** The branch of origin, such as "origin/main"; absent when there is none. */
  base: z.string().max(CHANGED_BRANCH_MAX_LENGTH).optional(),
  /** Absent when the repository could not be read. */
  comparedWith: z.enum(ComparedWith).optional(),
  files: z.array(ChangedFileSchema).max(CHANGED_FILES_MAX),
  omittedFiles: OmittedSchema,
});

/** What both contracts say of the changes of a folder. */
export const CHANGES_FIELDS: {
  repositories: z.ZodArray<typeof ChangedRepositorySchema>;
  omittedRepositories: z.ZodNumber;
  looseFiles: z.ZodArray<z.ZodString>;
  omittedLooseFiles: z.ZodNumber;
  isSearchCut: z.ZodBoolean;
} = {
  repositories: z.array(ChangedRepositorySchema).max(CHANGED_REPOSITORIES_MAX),
  omittedRepositories: OmittedSchema,
  /** The files outside of any repository: nothing tells what changed in them. */
  looseFiles: z.array(PathSchema.min(1)).max(LOOSE_FILES_MAX),
  omittedLooseFiles: OmittedSchema,
  /** Whether the folder was too large to be searched whole. */
  isSearchCut: z.boolean(),
};

/** What both contracts say of the diff of a file. */
export const FILE_DIFF_FIELDS: { text: z.ZodString; isCut: z.ZodBoolean } = {
  /** As Git writes it; "" when the file does not differ any more. */
  text: z.string().max(DIFF_TEXT_MAX_LENGTH),
  /** Whether the end of the diff is left out. */
  isCut: z.boolean(),
};

/** Kinds of the results of a changes_request. */
export const ChangesResultKind = { list: "list", diff: "diff", failed: "failed" } as const;

/** What the agent found, or why it could not. */
const ChangesResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal(ChangesResultKind.list), ...CHANGES_FIELDS }),
  z.strictObject({ kind: z.literal(ChangesResultKind.diff), ...FILE_DIFF_FIELDS }),
  z.strictObject({ kind: z.literal(ChangesResultKind.failed), reason: z.enum(ChangesFailure) }),
]);

/** The agent's answer to the changes_request of this id. */
export const ChangesAnswerSchema = z.strictObject({
  type: z.literal(MessageType.changesAnswer),
  requestId: z.uuid(),
  result: ChangesResultSchema,
});

export type ChangedFileName = z.infer<typeof ChangedFileNameSchema>;
export type ChangesRequest = z.infer<typeof ChangesRequestSchema>;
export type ChangedFile = z.infer<typeof ChangedFileSchema>;
export type ChangedRepository = z.infer<typeof ChangedRepositorySchema>;
export type ChangesResult = z.infer<typeof ChangesResultSchema>;
export type ChangesAnswer = z.infer<typeof ChangesAnswerSchema>;
export type ChangesFailureValue = (typeof ChangesFailure)[keyof typeof ChangesFailure];
