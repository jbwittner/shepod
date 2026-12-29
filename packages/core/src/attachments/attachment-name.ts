import { extname } from "node:path";

import { ATTACHMENT_NAME_MAX_LENGTH, cutText } from "@jbwittner/shepod-common";

/** What a name must not hold: it would write a line of its own, or show its end before its start. */
const HIDDEN_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

/** The name of a file whose own has nothing to show. */
const DEFAULT_NAME = "file";

/**
 * The name of a file from its percent-encoded header, without hidden characters and cut before its
 * extension; undefined when the header is missing or cannot be decoded.
 */
export function readAttachmentName(header: string | string[] | undefined): string | undefined {
  let name: string | undefined;
  if (typeof header === "string" && header !== "") {
    try {
      name = shownName(decodeURIComponent(header));
    } catch {
      // Not percent-encoded UTF-8: no page sends that.
    }
  }
  return name;
}

/** What is kept of this name. */
function shownName(name: string): string {
  let shown = name.replaceAll(HIDDEN_CHARACTER, "");
  if (shown.trim() === "") {
    shown = DEFAULT_NAME;
  } else if (shown.length > ATTACHMENT_NAME_MAX_LENGTH) {
    const extension = extname(shown);
    const start = shown.slice(0, shown.length - extension.length);
    const room = Math.max(ATTACHMENT_NAME_MAX_LENGTH - extension.length, 1);
    shown = cutText(`${cutText(start, room)}${extension}`, ATTACHMENT_NAME_MAX_LENGTH);
  }
  return shown;
}
