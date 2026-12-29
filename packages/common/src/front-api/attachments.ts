import { z } from "zod";

import { ATTACHMENTS_MAX, AttachmentSchema } from "../agent-protocol/attachments.ts";

/** Header with the percent-encoded name of a file sent to the core: in the address, a proxy would log it. */
export const ATTACHMENT_NAME_HEADER = "x-attachment-name";

/** The files of a message as its request names them: sent before, each one once, the field left out for none. */
export const AttachmentIdsSchema = z
  .array(z.uuid())
  .min(1)
  .max(ATTACHMENTS_MAX)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length);

/** The files of a message as its event shows them, the field left out for none. */
export const ShownAttachmentsSchema = z.array(AttachmentSchema).min(1).max(ATTACHMENTS_MAX);
