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
