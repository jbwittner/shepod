import { z } from "zod";

import { DigestSchema } from "./profile.ts";

/** Bytes in a megabyte, as formatSize() counts them. */
const MEGABYTE = 1024 * 1024;

/** Most files in a message. */
export const ATTACHMENTS_MAX = 10;

/** Largest file, in bytes. */
export const ATTACHMENT_SIZE_MAX: number = 10 * MEGABYTE;

/** Most bytes of all the files of a message. */
export const ATTACHMENTS_SIZE_MAX: number = 25 * MEGABYTE;

/** Longest name of a file. */
export const ATTACHMENT_NAME_MAX_LENGTH = 255;

/** Largest side of an image that a file may announce: PNG allows no more. */
const IMAGE_SIDE_MAX = 2 ** 31 - 1;

/** What the core tells of the type of a file, from its first bytes: an image that a page may show, or not. */
export const AttachmentType = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  other: "application/octet-stream",
} as const;

/** One of the values of AttachmentType. */
export type AttachmentTypeValue = (typeof AttachmentType)[keyof typeof AttachmentType];

/** The side of an image, in pixels. */
const ImageSideSchema = z.number().int().positive().max(IMAGE_SIDE_MAX);

/** A file that the user attached, without its content. */
export const AttachmentSchema = z.strictObject({
  /** Also names its folder on the agent, hence a UUID. */
  id: z.uuid(),
  /** As the user's system gave it: never a path to write to. */
  name: z.string().min(1).max(ATTACHMENT_NAME_MAX_LENGTH),
  mediaType: z.enum(AttachmentType),
  size: z.number().int().nonnegative().max(ATTACHMENT_SIZE_MAX),
  /** For an image only, when its header could be read. */
  width: ImageSideSchema.optional(),
  height: ImageSideSchema.optional(),
});

/** The same for the agent, which checks what it downloads. */
export const TurnAttachmentSchema = AttachmentSchema.extend({ digest: DigestSchema });

/** The files of a message, for the agent: at least one, since the field is left out otherwise. */
export const TurnAttachmentsSchema = z.array(TurnAttachmentSchema).min(1).max(ATTACHMENTS_MAX);

/** Start of the paths of the files, on the port of the agents' WebSocket. */
export const ATTACHMENT_DOWNLOAD_PREFIX = "/attachments/";

/** Path where an agent downloads this file, on the port of its WebSocket. */
export function attachmentDownloadPath(id: string): string {
  return `${ATTACHMENT_DOWNLOAD_PREFIX}${id}`;
}

export type Attachment = z.infer<typeof AttachmentSchema>;
export type TurnAttachment = z.infer<typeof TurnAttachmentSchema>;
