import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Reads a secret file, reread on each call so that a rotated secret takes effect without restart. */
export function readSecret(secretsDir: string, name: string): string | undefined {
  try {
    const value = readFileSync(join(secretsDir, name), "utf8").trim();
    return value || undefined;
  } catch {
    return undefined;
  }
}
