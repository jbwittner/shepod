import { readFileSync } from "node:fs";
import { join } from "node:path";

/** File holding the token this agent uses to talk to the core. */
export const CORE_TOKEN_FILE = "core_token";

/**
 * Reads a secret file without its surrounding spaces; undefined when it is missing or empty.
 * Reread on each call, so that a rotated secret takes effect without a restart.
 */
export function readSecret(secretsDir: string, name: string): string | undefined {
  let secret: string | undefined;
  try {
    const content = readFileSync(join(secretsDir, name), "utf8").trim();
    if (content !== "") {
      secret = content;
    }
  } catch {
    // A missing secret is reported by /readyz and /status, by name.
  }
  return secret;
}
