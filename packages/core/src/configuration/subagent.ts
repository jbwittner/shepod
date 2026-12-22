import {
  Effort,
  MaxTurnsSchema,
  ModelNameSchema,
  PROFILE_BYTES_MAX,
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_NAME_MAX_LENGTH,
} from "@jbwittner/shepod-common";
import { stringify } from "yaml";
import { z } from "zod";

import { ConfigurationError } from "./configuration-error.ts";
import { checkSettings, readYaml, splitFrontmatter } from "./document.ts";
import type { AgentContent } from "./repository-configuration.ts";
import { SKILL_NAME_PATTERN } from "./skill.ts";

/** The first line of the header, after the dashes. */
const HEADER_FIRST_LINE = 2;

/** Ends the header for Claude Code, even inside a value: the limits written after it would be lost. */
const HEADER_END = "---";

/** More than spaces: an empty list of tools could mean every tool. */
const NameListTextSchema = z.string().regex(/\S/);

/** Names of tools or skills, as Claude Code accepts them: a list, or a text with commas. */
const NameListSchema = z.union([NameListTextSchema, z.array(NameListTextSchema).min(1)]);

/** The header of a sub-agent. Strict: a misspelled limit would give it every tool. */
const SubagentSchema = z.strictObject({
  name: z.string().max(SKILL_NAME_MAX_LENGTH).regex(SKILL_NAME_PATTERN),
  description: z.string().max(SKILL_DESCRIPTION_MAX_LENGTH).regex(/\S/),
  tools: NameListSchema.optional(),
  disallowedTools: NameListSchema.optional(),
  model: ModelNameSchema.optional(),
  effort: z.enum(Effort).optional(),
  maxTurns: MaxTurnsSchema.optional(),
  skills: NameListSchema.optional(),
});

/** A sub-agent as the front end shows it, and the file to give to Claude Code. */
export type Subagent = AgentContent["subagents"][number] & { document: string };

/**
 * A sub-agent from the text of this file, written again from what was checked: Claude Code then
 * reads nothing else. Throws ConfigurationError for a wrong or an unknown field.
 */
export function readSubagent(path: string, text: string): Subagent {
  const { header, body } = splitFrontmatter(text);
  let fields: unknown;
  if (header !== undefined) {
    fields = readYaml(path, header, HEADER_FIRST_LINE);
  }
  const settings = checkSettings(path, SubagentSchema, fields);
  const newHeader = stringify(settings, { lineWidth: 0 });
  if (newHeader.includes(HEADER_END)) {
    throw new ConfigurationError(`\`${path}\`: no setting may hold three dashes`);
  }
  const document = `${HEADER_END}\n${newHeader}${HEADER_END}\n${body}`;
  if (Buffer.byteLength(document) > PROFILE_BYTES_MAX) {
    throw new ConfigurationError(`\`${path}\` is larger than 1 MiB`);
  }
  return { name: settings.name, description: settings.description, document };
}
