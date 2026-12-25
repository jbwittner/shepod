/** What a one-line summary cannot hold: line breaks, repeated spaces and control characters. */
const BLANKS = /[\s\p{Cc}]+/gu;

/** This text on one line, for the summary of what a tool was asked to do. */
export function oneLine(text: string): string {
  return text.replace(BLANKS, " ").trim();
}
