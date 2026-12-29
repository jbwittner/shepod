import { type Attachment, AttachmentType } from "@jbwittner/shepod-common";

/** Headers of an answer. */
export type FileHeaders = Record<string, string | number>;

/** Has the browser believe the type that the core gives. */
const NO_SNIFF = { "x-content-type-options": "nosniff" };

/** What a page of another site, or the file itself opened as a page, may do: nothing. */
const ISOLATION = {
  "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "private",
};

/** What encodeURIComponent leaves and a header's extended value must not hold. */
const UNENCODED_CHARACTER = /['()*]/g;

/** Base of the numbers of a percent-encoded character. */
const HEXADECIMAL = 16;

/** The headers of a file for the front end: only a known image is shown, anything else is saved. */
export function pageHeaders({ name, mediaType, size }: Attachment): FileHeaders {
  let disposition = "inline";
  if (mediaType === AttachmentType.other) {
    disposition = "attachment";
  }
  return {
    "content-type": mediaType,
    "content-length": size,
    "content-disposition": `${disposition}; filename*=UTF-8''${encodedName(name)}`,
    ...NO_SNIFF,
    ...ISOLATION,
  };
}

/** The headers of a file for an agent, which knows its type and its name from the turn. */
export function agentHeaders({ size }: Attachment): FileHeaders {
  return { "content-type": AttachmentType.other, "content-length": size, ...NO_SNIFF };
}

/** This name as the extended value of a header (RFC 8187). */
function encodedName(name: string): string {
  return encodeURIComponent(name).replaceAll(
    UNENCODED_CHARACTER,
    (character) => `%${character.charCodeAt(0).toString(HEXADECIMAL).toUpperCase()}`,
  );
}
