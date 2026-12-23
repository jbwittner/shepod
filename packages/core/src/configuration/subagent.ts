import { PROFILE_BYTES_MAX, type Subagent, SubagentSchema } from "@jbwittner/shepod-common";
import { stringify } from "yaml";

import { ConfigurationError } from "./configuration-error.ts";
import { checkSettings, readYaml, splitFrontmatter } from "./document.ts";

/** The first line of the header, after the dashes. */
const HEADER_FIRST_LINE = 2;

/** Ends the header for Claude Code, even inside a value: the limits written after it would be lost. */
const HEADER_END = "---";

/** The settings that the header holds: the instructions are the text after it, never one of them. */
const HeaderSchema = SubagentSchema.omit({ instructions: true });

/**
 * A sub-agent from the text of this file: the settings that were checked, and its instructions.
 * Throws ConfigurationError for a wrong or an unknown field.
 */
export function readSubagent(path: string, text: string): Subagent {
  const { header, body } = splitFrontmatter(text);
  let fields: unknown;
  if (header !== undefined) {
    fields = readYaml(path, header, HEADER_FIRST_LINE);
  }
  const settings = checkSettings(path, HeaderSchema, fields);
  // Written as Claude's driver does: the core refuses here what the agent would refuse at each turn.
  const newHeader = stringify(settings, { lineWidth: 0 });
  if (newHeader.includes(HEADER_END)) {
    throw new ConfigurationError(`\`${path}\`: no setting may hold three dashes`);
  }
  const document = `${HEADER_END}\n${newHeader}${HEADER_END}\n${body}`;
  if (Buffer.byteLength(document) > PROFILE_BYTES_MAX) {
    throw new ConfigurationError(`\`${path}\` is larger than 1 MiB`);
  }
  return { ...settings, instructions: body };
}
