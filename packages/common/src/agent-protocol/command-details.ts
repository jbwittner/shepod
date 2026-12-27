import { z } from "zod";

/** Longest part kept at the start of a command's text, and as much at its end. */
export const KEPT_PART_MAX_LENGTH = 16_000;

/** The names under which each provider reports that it runs a command. */
export const CommandTool = { claude: "Bash", codex: "command" } as const;

/** What is kept of a text: all of it, or its start and its end when it is too long. */
export const KeptTextSchema = z.strictObject({
  start: z.string().max(KEPT_PART_MAX_LENGTH),
  /** How many characters were left out between the two parts; 0 when they follow each other. */
  omitted: z.number().int().nonnegative(),
  end: z.string().max(KEPT_PART_MAX_LENGTH),
});

/** What is known of a command when it starts. */
export const CommandStartSchema = z.strictObject({ command: KeptTextSchema.optional() });

/** What a command gave, as far as its provider says it. */
export const CommandEndSchema = z.strictObject({
  /** Absent when it is not known, which an empty text does not mean. */
  output: KeptTextSchema.optional(),
  /** What the provider says apart from the output, such as why it did not run the command. */
  error: KeptTextSchema.optional(),
  exitCode: z.number().int().optional(),
  /** True when the provider had already cut the output: more is missing than what was left out. */
  isOutputCut: z.boolean().optional(),
});

export type KeptText = z.infer<typeof KeptTextSchema>;
export type CommandStart = z.infer<typeof CommandStartSchema>;
export type CommandEnd = z.infer<typeof CommandEndSchema>;

/** Whether the tool of this name runs commands, the only ones whose details are kept. */
export function isCommandTool(name: string): boolean {
  return name === CommandTool.claude || name === CommandTool.codex;
}
