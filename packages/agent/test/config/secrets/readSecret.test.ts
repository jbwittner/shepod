import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSecret } from "../../../src/config/secrets.ts";

/** Creates a temporary secrets folder holding these files. */
function secretsDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "shepod-secrets-"));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

describe("readSecret", () => {
  it("reads the secret without its trailing newline", () => {
    expect(readSecret(secretsDir({ core_token: "abc\n" }), "core_token")).toBe("abc");
  });

  it("returns undefined for a missing or empty secret", () => {
    const dir = secretsDir({ empty: "\n" });
    expect(readSecret(dir, "core_token")).toBeUndefined();
    expect(readSecret(dir, "empty")).toBeUndefined();
  });
});
