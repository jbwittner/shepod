import { z } from "zod";

import { splitsSecret } from "./secrets.ts";

/** How every token of claude setup-token starts. */
const TOKEN_PREFIX = "sk-ant-oat";

/** A message that says the API refused the token: the answer itself, or a retry announced before. */
const TokenRefusal = z.union([
  z.object({ type: z.literal("assistant"), error: z.literal("authentication_failed") }),
  z.object({
    type: z.literal("system"),
    subtype: z.literal("api_retry"),
    error_status: z.literal(401),
  }),
]);

/** What a scenario must show for its run to count. */
export type Expectation = "success" | "tool" | "stop" | "refused-token";

/** What one exchange showed, printed as its summary. */
export type Outcome = {
  scenario: string;
  messages: string[];
  result: { subtype: string; isError: boolean; details: string[] } | null;
  /** The error the SDK threw while it was read, if any. */
  threw: string | null;
  didTimeOut: boolean;
  /** Whether a tool gave a result that is not an error. */
  didToolRun: boolean;
  isTokenRefused: boolean;
  /** Null when the turn was not stopped. */
  stop: {
    wasToolRunning: boolean;
    interruptResponse: unknown;
    interruptError: string | null;
    needed5sAbort: boolean;
    messagesAfter: string[];
  } | null;
  sessionInfoBefore: boolean;
  sessionInfoAfter: boolean;
  sessionFileAfter: boolean;
};

/** Says why an exchange's recording must not be written; undefined when it may be. */
export function findRefusalToRecord(
  expectation: Expectation,
  outcome: Outcome,
  rawRecording: string,
  token: string | undefined,
): string | undefined {
  const { result, stop, didTimeOut } = outcome;
  const hasSucceeded = result?.isError === false && !didTimeOut;
  let wentAsExpected: boolean;
  if (expectation === "success") {
    wentAsExpected = hasSucceeded;
  } else if (expectation === "tool") {
    wentAsExpected = hasSucceeded && outcome.didToolRun;
  } else if (expectation === "stop") {
    const wasStoppedCleanly =
      stop?.wasToolRunning === true && !stop.needed5sAbort && stop.interruptError === null;
    wentAsExpected = wasStoppedCleanly && !didTimeOut;
  } else {
    // Another error, such as a lost network, must not replace the recording of the refusal.
    wentAsExpected = result?.isError === true && outcome.isTokenRefused;
  }
  let refusal: string | undefined;
  if (!wentAsExpected) {
    refusal = "it did not go as expected";
  } else if (splitsSecret(rawRecording, token)) {
    // redact() sees one line at a time, so it cannot remove a secret cut over several deltas.
    refusal = "a secret is cut over its deltas";
  }
  return refusal;
}

/** Tells whether a message says that the API refused the token. */
export function isTokenRefusal(message: unknown): boolean {
  return TokenRefusal.safeParse(message).success;
}

/** Refuses, without quoting it, a token that cannot be one of claude setup-token's. */
export function checkTokenShape(token: string): void {
  const hasWhitespace = /\s/.test(token);
  if (hasWhitespace || !token.startsWith(TOKEN_PREFIX)) {
    // The prefix is not quoted: redact() would replace it, as anything shaped like a key.
    throw new Error(
      "The token holds spaces or does not start as those of claude setup-token do: " +
        "the paste was probably cut by a line break.",
    );
  }
}
