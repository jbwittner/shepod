import { cutText } from "@jbwittner/shepod-common";
import { LineCounter, parseDocument } from "yaml";
import type { z } from "zod";

import { ConfigurationError } from "./configuration-error.ts";

/** The character that no text of a configuration holds. */
const NUL_CHARACTER = "\0";

/** Longest YAML text: reading a larger one takes seconds, during which the core does nothing else. */
const YAML_MAX_LENGTH = 65_536;

/** Longest name of an unknown setting that an error quotes. */
const SETTING_NAME_MAX_LENGTH = 64;

/** The header of a Markdown file, between two lines of three dashes. */
const FRONTMATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)/;

/** What a value must be, in words, by zod's name of its type. */
const TYPE_NAMES: ReadonlyMap<string, string> = new Map([
  ["string", "a text"],
  ["number", "a number"],
  ["int", "a whole number"],
  ["boolean", "true or false"],
  ["array", "a list"],
  ["object", "a group of settings"],
  ["record", "a group of settings"],
]);

/** A Markdown file: its header, undefined when it has none, and what follows. */
export type MarkdownDocument = { header: string | undefined; body: string };

/** The text of a file; throws ConfigurationError when its bytes are not one. */
export function readText(path: string, content: Buffer): string {
  let text: string | undefined;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    // Handled below, with the texts that hold a NUL character.
  }
  if (text === undefined || text.includes(NUL_CHARACTER)) {
    throw new ConfigurationError(`\`${path}\` is not a UTF-8 text`);
  }
  return text;
}

/**
 * The value of a YAML text, which starts at this line of its file. Throws ConfigurationError with
 * the line only: the words of the library quote the file.
 */
export function readYaml(path: string, text: string, firstLine = 1): unknown {
  if (text.length > YAML_MAX_LENGTH) {
    throw new ConfigurationError(`\`${path}\` holds more than 64 KiB of settings`);
  }
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter, prettyErrors: false });
  const error = document.errors[0];
  if (error !== undefined) {
    const line = lineCounter.linePos(error.pos[0]).line + firstLine - 1;
    throw new ConfigurationError(`\`${path}\`: invalid YAML at line ${line}`);
  }
  let value: unknown;
  try {
    value = document.toJS();
  } catch {
    // Too many aliases, or one that names nothing.
    throw new ConfigurationError(`\`${path}\`: invalid YAML`);
  }
  return value;
}

/**
 * The settings of a file once checked, with their defaults; the parent names the setting that
 * holds them. Throws ConfigurationError for the first wrong one, without its value.
 */
export function checkSettings<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  value: unknown,
  parent = "",
): z.output<Schema> {
  const result = schema.safeParse(value, { reportInput: true });
  if (!result.success) {
    const { issues } = result.error;
    // A misspelled setting also makes the right one missing: its own name helps more.
    const issue = issues.find(({ code }) => code === "unrecognized_keys") ?? issues[0];
    let explanation = "settings are expected";
    if (issue !== undefined) {
      explanation = describeIssue(issue, parent);
    }
    throw new ConfigurationError(`\`${path}\`: ${explanation}`);
  }
  return result.data;
}

/** Separates the header of a Markdown file from its body. */
export function splitFrontmatter(text: string): MarkdownDocument {
  let document: MarkdownDocument = { header: undefined, body: text };
  const match = FRONTMATTER.exec(text);
  if (match !== null) {
    document = { header: match[1] ?? "", body: text.slice(match[0].length) };
  }
  return document;
}

/** What is wrong with a setting, in words that quote no value. */
function describeIssue(issue: z.core.$ZodIssue, parent: string): string {
  const name = [parent, ...issue.path.map(String)].filter((part) => part !== "").join(".");
  let explanation = `\`${name}\` is not valid`;
  if (issue.code === "unrecognized_keys") {
    const key = cutText(issue.keys[0] ?? "", SETTING_NAME_MAX_LENGTH);
    const prefix = name === "" ? "" : `${name}.`;
    explanation = `unknown setting \`${prefix}${key}\``;
  } else if (name === "") {
    explanation = "settings are expected";
  } else if (issue.path.length === 0) {
    explanation = `\`${name}\` holds no settings`;
  } else if (issue.input === undefined) {
    explanation = `\`${name}\` is missing`;
  } else if (issue.code === "invalid_value") {
    explanation = `\`${name}\` must be ${joinChoices(issue.values.map(String))}`;
  } else if (issue.code === "invalid_type") {
    explanation = `\`${name}\` must be ${TYPE_NAMES.get(issue.expected) ?? "something else"}`;
  } else if (issue.code === "custom") {
    // The words of our own schemas, which quote no value.
    explanation = `\`${name}\` ${issue.message}`;
  } else if (issue.code === "invalid_format") {
    explanation = `\`${name}\` has an unsupported format`;
  } else if (issue.code === "too_big") {
    explanation = `\`${name}\` must ${describeBound(issue.origin, "at most", issue.maximum)}`;
  } else if (issue.code === "too_small") {
    explanation = `\`${name}\` must ${describeBound(issue.origin, "at least", issue.minimum)}`;
  }
  return explanation;
}

/** "a, b or c". */
function joinChoices(choices: string[]): string {
  const last = choices.at(-1) ?? "";
  const others = choices.slice(0, -1).join(", ");
  let joined = last;
  if (others !== "") {
    joined = `${others} or ${last}`;
  }
  return joined;
}

/** What a bound asks of a value: a length for a text or a list, otherwise the value itself. */
function describeBound(origin: string, direction: string, bound: number | bigint): string {
  let description = `be ${direction} ${bound}`;
  if (origin === "string") {
    description = `hold ${direction} ${bound} characters`;
  } else if (origin === "array") {
    description = `hold ${direction} ${bound} items`;
  }
  return description;
}
