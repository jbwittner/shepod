import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { CommandTool } from "@jbwittner/shepod-common";
import { z } from "zod";

import type { RawCommandEnd } from "./command-details.ts";

/** What is read in the input of Bash. */
const InputSchema = z.object({ command: z.string() });

/** What Claude Code gives after a command that succeeded; the real one puts both outputs in stdout. */
const SuccessSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  /** True when stdout is an image, encoded. */
  isImage: z.boolean().optional(),
  /** Set for a command that goes on in the background: its output is not known yet. */
  backgroundTaskId: z.string().optional(),
  /** Set when stdout holds only the start of a long output. */
  persistedOutputPath: z.string().optional(),
});

/** Starts what Claude Code gives after a command that failed, or that it refused to run. */
const ERROR_PREFIX = "Error: ";

/** The first line of the error of a command that ran; its output follows. */
const EXIT_CODE_LINE = /^Exit code (\d+)(?:\n|$)/;

/** What Claude Code writes in place of the middle of a long error. */
const TRUNCATION_MARK = /\n\.\.\. \[\d+ characters truncated\] \.\.\.\n/;

/** What Claude gets in place of a long output: where the whole of it is, then its start. */
const PERSISTED_OUTPUT =
  /^<persisted-output>\n[^\n]*\n\nPreview [^\n]*:\n([\s\S]*?)(?:\n\.\.\.)?\n<\/persisted-output>$/;

/** The commands that this message of Claude runs, whole and with their tokens, by the id of their tool. */
export function readCommands(message: SDKMessage): Map<string, string> {
  const commands = new Map<string, string>();
  if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type === "tool_use" && block.name === CommandTool.claude) {
        const input = InputSchema.safeParse(block.input);
        if (input.success) {
          commands.set(block.id, input.data.command);
        }
      }
    }
  }
  return commands;
}

/** How many results of tools this message holds. */
export function countToolResults(message: SDKMessage): number {
  let count = 0;
  if (message.type === "user" && Array.isArray(message.message.content)) {
    count = message.message.content.filter((block) => block.type === "tool_result").length;
  }
  return count;
}

/**
 * What the result of Bash says of the command, with its tokens. Empty for a command that was stopped,
 * and for a form that is not known: the format is not documented.
 */
export function readCommandEnd(result: unknown): RawCommandEnd {
  let end: RawCommandEnd = {};
  const success = SuccessSchema.safeParse(result).data;
  if (success !== undefined) {
    const isOutputKnown = success.isImage !== true && success.backgroundTaskId === undefined;
    if (isOutputKnown) {
      end.output = success.stdout;
    }
    if (success.stderr !== "") {
      end.error = success.stderr;
    }
    if (isOutputKnown && success.persistedOutputPath !== undefined) {
      end.isOutputCut = true;
    }
  } else if (typeof result === "string" && result.startsWith(ERROR_PREFIX)) {
    end = readError(result.slice(ERROR_PREFIX.length));
  }
  return end;
}

/**
 * The same, read in the text that Claude gets, with its tokens: Claude Code gives no other result for
 * a command of a sub-agent that succeeded. Empty when this message holds no text for this tool.
 */
export function readToolText(message: SDKMessage, toolUseId: string): RawCommandEnd {
  let end: RawCommandEnd = {};
  if (message.type === "user" && Array.isArray(message.message.content)) {
    for (const block of message.message.content) {
      const isResult = block.type === "tool_result" && block.tool_use_id === toolUseId;
      if (isResult && typeof block.content === "string") {
        if (block.is_error === true) {
          end = readError(block.content);
        } else {
          const [, start] = PERSISTED_OUTPUT.exec(block.content) ?? [];
          end = { output: start ?? block.content };
          if (start !== undefined) {
            end.isOutputCut = true;
          }
        }
      }
    }
  }
  return end;
}

/** What this error says: the exit code and the output of a command that ran, or why it did not. */
function readError(error: string): RawCommandEnd {
  const end: RawCommandEnd = {};
  const [line, code] = EXIT_CODE_LINE.exec(error) ?? [];
  if (line === undefined) {
    end.error = error;
  } else {
    end.output = error.slice(line.length);
    end.exitCode = Number(code);
  }
  if (TRUNCATION_MARK.test(error)) {
    end.isOutputCut = true;
  }
  return end;
}
