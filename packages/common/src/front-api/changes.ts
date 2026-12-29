import { z } from "zod";

import { CHANGES_FIELDS, FILE_DIFF_FIELDS } from "../agent-protocol/changes.ts";
import { LOSS_FIELDS } from "../agent-protocol/deletion.ts";

/** Response of GET /api/conversations/<id>/changes: what changed in the folder of the conversation. */
export const ChangesSchema = z.strictObject(CHANGES_FIELDS);

/** Response of GET /api/conversations/<id>/changes/diff: the diff of one file. */
export const FileDiffSchema = z.strictObject(FILE_DIFF_FIELDS);

/** Response of GET /api/conversations/<id>/loss: what its deletion would lose. */
export const LossSchema = z.strictObject(LOSS_FIELDS);

export type Changes = z.infer<typeof ChangesSchema>;
export type FileDiff = z.infer<typeof FileDiffSchema>;
export type Loss = z.infer<typeof LossSchema>;
