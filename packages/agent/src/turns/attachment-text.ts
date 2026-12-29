import { AttachmentType, formatSize } from "@jbwittner/shepod-common";

import type { ReceivedAttachment } from "./agent-driver.ts";

/** Largest image that a model is shown: past it, the API refuses the image once it is in base64. */
const SHOWN_IMAGE_SIZE_MAX = 5 * 1024 * 1024;

/**
 * Longest side of an image that a model is shown, in pixels. Claude refuses more once a conversation holds
 * over 20 images: every later message would then fail.
 */
const SHOWN_IMAGE_SIDE_MAX = 3_000;

/** What comes before the list of the files. */
const LIST_TITLE = "Files attached by the user:";

/** Whether the model can be shown this file at once: an image within the limits of the providers. */
export function isShownImage(attachment: ReceivedAttachment): boolean {
  const { mediaType, size, width = Infinity, height = Infinity } = attachment;
  const isImage = mediaType !== AttachmentType.other;
  const isSmall = size <= SHOWN_IMAGE_SIZE_MAX && Math.max(width, height) <= SHOWN_IMAGE_SIDE_MAX;
  return isImage && isSmall;
}

/**
 * The user's text, then where each file is on the disk and whether the model sees it, for the model only.
 * The text alone without files.
 */
export function withAttachmentList(
  text: string,
  attachments: readonly ReceivedAttachment[],
  takesImages = true,
): string {
  let complete = text;
  if (attachments.length > 0) {
    const lines = attachments.map((attachment) => {
      const { path, mediaType, size } = attachment;
      let description = formatSize(size);
      if (mediaType !== AttachmentType.other) {
        description = `${mediaType}, ${description}`;
        if (!takesImages) {
          description = `${description}, not shown: this model takes text only`;
        } else if (isShownImage(attachment)) {
          description = `${description}, shown above`;
        } else {
          description = `${description}, not shown: open the file to see it`;
        }
      }
      return `- ${path} (${description})`;
    });
    complete = [text, "", LIST_TITLE, ...lines].join("\n");
  }
  return complete;
}
