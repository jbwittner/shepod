/** Longest reason that a WebSocket accepts at its close, in bytes of UTF-8: ws throws above it. */
const CLOSE_REASON_MAX_BYTES = 123;

/** The start of this reason that a close of the WebSocket accepts; no character is cut in two. */
export function closeReason(reason: string): string {
  // Writes whole characters only, and tells how much of the text they are.
  const { read } = new TextEncoder().encodeInto(reason, new Uint8Array(CLOSE_REASON_MAX_BYTES));
  return reason.slice(0, read);
}
