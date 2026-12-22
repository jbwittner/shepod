import { posix } from "node:path";

import {
  cutText,
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_NAME_MAX_LENGTH,
} from "@jbwittner/shepod-common";

import { ConfigurationError } from "./configuration-error.ts";
import { readYaml, splitFrontmatter } from "./document.ts";
import type { AgentContent } from "./repository-configuration.ts";

/** The file that makes a folder a skill. */
export const SKILL_FILE_NAME = "SKILL.md";

/** A name that is also one of a folder, which gives the skill its name in Claude Code. */
export const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;

/** Quotes around a value, which YAML would have removed. */
const QUOTES = /^(["'])(.*)\1$/;

/** One skill, as the front end shows it. */
type Skill = AgentContent["skills"][number];

/**
 * The name and the description of a skill, from the SKILL.md of this folder. The other fields are
 * Claude Code's. Throws ConfigurationError when either of these two cannot be used.
 */
export function readSkill(folder: string, text: string): Skill {
  const path = posix.join(folder, SKILL_FILE_NAME);
  const header = splitFrontmatter(text).header ?? "";
  const fields = readLeniently(path, header);
  const name = textOf(fields["name"]) ?? posix.basename(folder);
  const description = textOf(fields["description"]);
  if (description === undefined) {
    throw new ConfigurationError(`\`${path}\`: \`description\` is missing`);
  }
  const isUsableName = SKILL_NAME_PATTERN.test(name) && name.length <= SKILL_NAME_MAX_LENGTH;
  if (!isUsableName) {
    throw new ConfigurationError(
      `\`${path}\`: \`name\` must hold letters, digits, dots, dashes and underscores, ${SKILL_NAME_MAX_LENGTH} at most`,
    );
  }
  return { name, description: cutText(description, SKILL_DESCRIPTION_MAX_LENGTH), folder };
}

/** The fields of a header, line by line when it is not valid YAML, as Claude Code also accepts it. */
function readLeniently(path: string, header: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = readYaml(path, header);
  } catch {
    value = {
      name: readLine(header, "name"),
      description: readLine(header, "description"),
    };
  }
  let fields: Record<string, unknown> = {};
  if (typeof value === "object" && value !== null) {
    fields = value as Record<string, unknown>;
  }
  return fields;
}

/** What follows "<field>:" on its line, without quotes; undefined when no line starts so. */
function readLine(header: string, field: string): string | undefined {
  const start = `${field}:`;
  const line = header.split("\n").find((one) => one.startsWith(start));
  return line?.slice(start.length).trim().replace(QUOTES, "$2");
}

/** A text without its outer spaces; undefined when it is blank or not a text. */
function textOf(value: unknown): string | undefined {
  let text: string | undefined;
  if (typeof value === "string" && value.trim() !== "") {
    text = value.trim();
  }
  return text;
}
