import { cutText, KEPT_PART_MAX_LENGTH, type KeptText } from "@jbwittner/shepod-common";

/** The last half of an emoji pair at the start of a text: its first half was cut off. */
const STARTS_WITH_SECOND_HALF = /^[\uDC00-\uDFFF]/;

/** The start of this text, as long as the contract accepts, and how much is left out after it. */
export function keepStart(text: string): KeptText {
  const start = cutText(text, KEPT_PART_MAX_LENGTH);
  return { start, omitted: text.length - start.length, end: "" };
}

/** The start and the end of this text, as long as the contract accepts, and how much is left out between them. */
export function keepEnds(text: string): KeptText {
  const start = cutText(text, KEPT_PART_MAX_LENGTH);
  const rest = text.slice(start.length);
  let end = rest.slice(-KEPT_PART_MAX_LENGTH);
  const isCharacterCut = end.length < rest.length && STARTS_WITH_SECOND_HALF.test(end);
  if (isCharacterCut) {
    end = end.slice(1);
  }
  return { start, omitted: rest.length - end.length, end };
}
