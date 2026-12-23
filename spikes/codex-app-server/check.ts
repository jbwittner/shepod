// Names the written files that may hold a secret, without the container: node check.ts <folder>…
import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

import { PLACEHOLDER, redact } from "./redact.ts";

/** The extensions of the files to check: the transcripts and the results. */
const CHECKED_EXTENSIONS = [".jsonl", ".json"];

/** The exit code when a file may hold a secret, or when there is nothing to check. */
const EXIT_CODE_UNSAFE = 1;

/** The fields that hold a piece of a streamed text, and how each piece is encoded. */
const DELTA_ENCODINGS = { delta: "utf8", stdin: "utf8", deltaBase64: "base64" } as const;

/** The fields that tell which streamed text a piece belongs to; each event has some of them. */
const STREAM_KEYS = [
  "threadId",
  "turnId",
  "itemId",
  "processId",
  "processHandle",
  "requestId",
  "stream",
  "role",
  "summaryIndex",
  "contentIndex",
];

/** Stands between two deltas; no text holds it. */
const DELTA_BOUNDARY = "\u0000";

/** The characters of a secret, which may go on in the next delta or start in the previous one. */
const SECRET_CHARACTER = "[\\w.+*%-]";

/**
 * A masked secret with nothing between it and the end of its delta that would close it. What was
 * masked may be "Some", when the next delta starts with "(" and the value.
 */
const CUT_SECRET = new RegExp(
  `${PLACEHOLDER}${SECRET_CHARACTER}*${DELTA_BOUNDARY}(?:${SECRET_CHARACTER}|\\(|${PLACEHOLDER})|` +
    `${SECRET_CHARACTER}${DELTA_BOUNDARY}${SECRET_CHARACTER}*${PLACEHOLDER}`,
);

/** Reads a file's JSON values: one for a whole document, else one per line. Throws on anything else. */
function parseValues(text: string): unknown[] {
  let values: unknown[];
  try {
    values = [JSON.parse(text)];
  } catch {
    const lines = text.split("\n").filter((line) => line !== "");
    values = lines.map((line): unknown => JSON.parse(line));
  }
  return values;
}

/** Adds to `streams` the pieces of streamed text found anywhere in a value, by stream, in order. */
function collectDeltas(value: unknown, streams: Map<string, Buffer[]>): void {
  if (typeof value === "object" && value !== null) {
    const fields = new Map<string, unknown>(Object.entries(value));
    for (const [name, encoding] of Object.entries(DELTA_ENCODINGS)) {
      const delta = fields.get(name);
      if (typeof delta === "string" && delta !== "") {
        const stream = JSON.stringify([name, ...STREAM_KEYS.map((key) => fields.get(key))]);
        const deltas = streams.get(stream) ?? [];
        deltas.push(Buffer.from(delta, encoding));
        streams.set(stream, deltas);
      }
    }
    for (const item of fields.values()) {
      collectDeltas(item, streams);
    }
  }
}

/**
 * Tells whether a written file, JSON lines or one document, may hold a secret: something redact()
 * masks, whole or cut over the deltas of an item, or a line that cannot be read.
 */
export function holdsSecret(lines: string): boolean {
  let isHolding: boolean;
  try {
    const values = parseValues(lines);
    const streams = new Map<string, Buffer[]>();
    collectDeltas(values, streams);
    const texts = [...streams.values()].map((deltas) => Buffer.concat(deltas).toString("utf8"));
    const isUnredacted = [...values, ...texts].some(
      (value) => JSON.stringify(redact(value)) !== JSON.stringify(value),
    );
    const isCut = [...streams.values()].some((deltas) =>
      CUT_SECRET.test(deltas.map((delta) => delta.toString("utf8")).join(DELTA_BOUNDARY)),
    );
    isHolding = isUnredacted || isCut;
  } catch {
    // The parser's error quotes the line: it is not passed on.
    isHolding = true;
  }
  return isHolding;
}

if (import.meta.main) {
  const folders = process.argv.slice(2);
  const files: string[] = [];
  const emptyFolders: string[] = [];
  for (const folder of folders) {
    const names = readdirSync(folder).filter((name) => CHECKED_EXTENSIONS.includes(extname(name)));
    files.push(...names.map((name) => join(folder, name)));
    if (names.length === 0) {
      emptyFolders.push(folder);
    }
  }
  const offendingFiles = files.filter((file) => holdsSecret(readFileSync(file, "utf8")));
  for (const file of offendingFiles) {
    process.stdout.write(`may hold a secret: ${file}\n`);
  }
  for (const folder of emptyFolders) {
    process.stderr.write(`no file to check: ${folder}\n`);
  }
  if (folders.length === 0) {
    process.stderr.write("Give the folders of the transcripts and the results.\n");
  }
  const isSafe = files.length > 0 && offendingFiles.length === 0 && emptyFolders.length === 0;
  if (isSafe) {
    process.stdout.write(`no secret found in ${files.length} files\n`);
  } else {
    process.stdout.write(`${files.length} files checked\n`);
    process.exitCode = EXIT_CODE_UNSAFE;
  }
}
