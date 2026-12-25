import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import { cutText } from "@jbwittner/shepod-common";

/** Longest part of a repository's instructions that is given to the model. */
const INSTRUCTIONS_MAX_LENGTH = 40_000;

/**
 * The start of the instructions that a conversation's folder holds under this name; empty when there
 * are none, or when they are a link out of the folder.
 */
export function readInstructions(folder: string, fileName: string): string {
  let instructions = "";
  try {
    const file = realpathSync(join(folder, fileName));
    // A cloned repository could otherwise have any file sent to the model, even a login.
    const isInFolder = file.startsWith(`${realpathSync(folder)}${sep}`);
    if (isInFolder && statSync(file).isFile()) {
      instructions = readFileSync(file, "utf8");
    }
  } catch {
    // Most often there is none.
  }
  return cutText(instructions, INSTRUCTIONS_MAX_LENGTH);
}
