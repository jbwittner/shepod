import { redact } from "../redact.ts";

/** A made-up token shaped like a real one. */
export const SHAPED_TOKEN = "sk-ant-oat01-MADEUPAAAABBBBCCCC";

/** A recording as the script writes it: each line redacted on its own. */
export function redactLines(recording: string, token: string | undefined): string {
  const lines = recording.split("\n").filter((text) => text !== "");
  return lines.map((text) => `${redact(text, token)}\n`).join("");
}

/** Every way to cut a text in two pieces. */
export function listSplits(text: string): string[][] {
  return Array.from({ length: text.length - 1 }, (_, index) => [
    text.slice(0, index + 1),
    text.slice(index + 1),
  ]);
}

/** One line of a recording: the given message as the SDK wrote it. */
export function line(message: unknown): string {
  return `${JSON.stringify(message)}\n`;
}

/** One stream event's line. */
export function streamEvent(event: unknown): string {
  return line({ type: "stream_event", parent_tool_use_id: null, event });
}

/** The lines of one content block streamed as the given deltas. */
export function textBlock(index: number, chunks: string[]): string {
  const start = streamEvent({ type: "content_block_start", index });
  const deltas = chunks.map((text) =>
    streamEvent({ type: "content_block_delta", index, delta: { type: "text_delta", text } }),
  );
  return [start, ...deltas].join("");
}
