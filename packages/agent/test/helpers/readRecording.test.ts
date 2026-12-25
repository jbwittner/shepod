import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

/** The folder of the exchanges recorded with the real Claude Code. */
const RECORDINGS = new URL("../recordings/", import.meta.url);

/** The names of the recordings. */
const NAMES = readdirSync(RECORDINGS).filter((name) => name.endsWith(".jsonl"));

/** The version of Claude Code that the installed SDK runs. */
function installedVersion(): string {
  const sdk = new URL("package.json", import.meta.resolve("@anthropic-ai/claude-agent-sdk"));
  const manifest = z.object({ claudeCodeVersion: z.string() });
  return manifest.parse(JSON.parse(readFileSync(sdk, "utf8"))).claudeCodeVersion;
}

/** Every version of Claude Code that this recording names. */
function recordedVersions(name: string): string[] {
  const text = readFileSync(new URL(name, RECORDINGS), "utf8");
  const matches = text.matchAll(/"claude_code_version":"([^"]+)"/g);
  return Array.from(matches, (match) => match[1] ?? "");
}

describe("readRecording", () => {
  it.each(NAMES)("replays the Claude Code of the installed SDK: %s", (name) => {
    const versions = new Set(recordedVersions(name));

    expect(
      versions,
      "The SDK changed: record the exchanges again, and run the check:* scripts.",
    ).toEqual(new Set([installedVersion()]));
  });
});
