import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { EMAIL_PLACEHOLDER, HOME_PLACEHOLDER, redact, TOKEN_PLACEHOLDER } from "./redact.ts";

/** The extension of a recording: one JSON message per line. */
const RECORDING_EXTENSION = ".jsonl";

/** What redact() writes in place of a secret; what followed it in the stream may be its end. */
const PLACEHOLDERS = [TOKEN_PLACEHOLDER, EMAIL_PLACEHOLDER, HOME_PLACEHOLDER];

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

/** Lists a recording's messages, one per line. */
function listLines(recording: string): string[] {
  return recording.split("\n").filter((line) => line !== "");
}

/**
 * Tells whether a written recording may hold a secret: something redact() removes, in a line or over
 * the deltas of a block, a placeholder in those deltas, or a line that cannot be read.
 */
export function holdsSecret(recording: string, token: string | undefined): boolean {
  let isHolding: boolean;
  try {
    const lines = listLines(recording);
    const blocks = joinDeltas(lines);
    const messages = lines.map((line) => JSON.stringify(JSON.parse(line)));
    const texts = blocks.map((text) => JSON.stringify(text));
    const isUnredacted = [...messages, ...texts].some((json) => redact(json, token) !== json);
    const isCut = blocks.some((text) => PLACEHOLDERS.some((mark) => text.includes(mark)));
    isHolding = isUnredacted || isCut;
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

/**
 * Tells whether redacting a raw recording line by line would leave a secret cut over deltas: each
 * block's redacted deltas must join into what redacting the joined block gives.
 */
export function splitsSecret(recording: string, token: string | undefined): boolean {
  const lines = listLines(recording);
  const written = joinDeltas(lines.map((line) => redact(line, token)));
  return joinDeltas(lines).some((text, block) => {
    const expected = redact(JSON.stringify(text), token);
    return expected !== JSON.stringify(written[block]);
  });
}
