import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { redact } from "./redact.ts";

/** The extension of a recording: one JSON message per line. */
const RECORDING_EXTENSION = ".jsonl";

/** A stream event that starts a content block or adds to it; other lines do not match. */
const ContentBlockLine = z.object({
  type: z.literal("stream_event"),
  parent_tool_use_id: z.string().nullish(),
  event: z.object({
    type: z.enum(["content_block_start", "content_block_delta"]),
    index: z.number(),
    delta: z
      .object({
        text: z.string().optional(),
        thinking: z.string().optional(),
        partial_json: z.string().optional(),
      })
      .optional(),
  }),
});

/** Joins the deltas of each streamed content block, where a secret may be cut in pieces. */
function joinDeltas(lines: string[]): string[] {
  const finished: string[] = [];
  const open = new Map<string, string>();
  for (const line of lines) {
    const parsed = ContentBlockLine.safeParse(JSON.parse(line));
    if (parsed.success) {
      const { event, parent_tool_use_id: parent } = parsed.data;
      const key = `${parent ?? ""}:${event.index}`;
      const soFar = open.get(key) ?? "";
      if (event.type === "content_block_start") {
        finished.push(soFar);
        open.set(key, "");
      } else {
        const { text = "", thinking = "", partial_json: json = "" } = event.delta ?? {};
        open.set(key, `${soFar}${text}${thinking}${json}`);
      }
    }
  }
  return [...finished, ...open.values()];
}

/**
 * Tells whether a recording still holds something that redact() removes, in a line or cut over the
 * deltas of a content block; true too when a line cannot be read, since it cannot be checked.
 */
export function holdsSecret(recording: string, token: string | undefined): boolean {
  const lines = recording.split("\n").filter((line) => line !== "");
  let isHolding: boolean;
  try {
    const texts = joinDeltas(lines).map((text) => JSON.stringify(text));
    const messages = lines.map((line) => JSON.stringify(JSON.parse(line)));
    isHolding = [...messages, ...texts].some((json) => redact(json, token) !== json);
  } catch {
    // The parser's error quotes the line: it is not passed on.
    isHolding = true;
  }
  return isHolding;
}

/** Names the recordings of a folder that hold a secret; never what they hold. */
export function listFilesWithSecrets(folder: string, token: string | undefined): string[] {
  const recordings = readdirSync(folder).filter((file) => file.endsWith(RECORDING_EXTENSION));
  return recordings.filter((file) => holdsSecret(readFileSync(join(folder, file), "utf8"), token));
}
