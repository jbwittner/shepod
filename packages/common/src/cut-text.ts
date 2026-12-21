/** The last half of an emoji pair at the start of a text: cutting there would break the character. */
const STARTS_WITH_SECOND_HALF = /^[\uDC00-\uDFFF]/;

/** The first half of an emoji pair at the end of a text. */
const ENDS_WITH_FIRST_HALF = /[\uD800-\uDBFF]$/;

/** The beginning of this text, at most this long, never ending on half of a character such as an emoji. */
export function cutText(text: string, maxLength: number): string {
  let cut = text.slice(0, maxLength);
  const isCharacterCut =
    ENDS_WITH_FIRST_HALF.test(cut) && STARTS_WITH_SECOND_HALF.test(text.slice(maxLength));
  if (isCharacterCut) {
    cut = cut.slice(0, -1);
  }
  return cut;
}
