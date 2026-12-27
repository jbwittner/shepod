import { stripVTControlCharacters } from "node:util";

import type { CommandEnd, CommandStart, KeptText } from "@jbwittner/shepod-common";

import { keepEnds, keepStart } from "../turns/keep-text.ts";
import type { TokenRedactor } from "./token-redactor.ts";

/** What a provider says of the end of a command, tokens included; what it does not say is absent. */
export type RawCommandEnd = {
  output?: string;
  error?: string;
  exitCode?: number;
  /** True when the provider cut the output by itself. */
  isOutputCut?: boolean;
};

/** What the user can read of this command, without any token. */
export function startDetails(command: string, redactor: TokenRedactor): CommandStart {
  return { command: keepStart(redactor.redact(command)) };
}

/** What the user can read of the end of a command, without any token; empty when nothing is known. */
export function endDetails(raw: RawCommandEnd, redactor: TokenRedactor): CommandEnd {
  const details: CommandEnd = {};
  if (raw.output !== undefined) {
    details.output = keepOutput(raw.output, redactor);
  }
  if (raw.error !== undefined) {
    details.error = keepOutput(raw.error, redactor);
  }
  if (raw.exitCode !== undefined && Number.isSafeInteger(raw.exitCode)) {
    details.exitCode = raw.exitCode;
  }
  if (raw.isOutputCut === true) {
    details.isOutputCut = true;
  }
  return details;
}

/**
 * The two ends of what a command printed, in this order: a color in the middle of a token would hide it
 * from the redactor, and so would a cut.
 */
function keepOutput(text: string, redactor: TokenRedactor): KeptText {
  return keepEnds(redactor.redact(stripVTControlCharacters(text)));
}
