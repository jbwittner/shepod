import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MADE_UP_EMAIL, receivedLine, streamedMessage } from "../helpers.ts";

/** The command under test. */
const CHECK = join(import.meta.dirname, "../../check.ts");

/** Runs the command on the given folders. */
function runCheck(...folders: string[]): { status: number | null; output: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CHECK, ...folders], {
    encoding: "utf8",
  });
  return { status, output: `${stdout}${stderr}` };
}

describe("node check.ts", () => {
  let transcripts: string;
  let results: string;
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "codex-check-"));
    transcripts = join(root, "transcripts");
    results = join(root, "results");
    mkdirSync(transcripts);
    mkdirSync(results);
    writeFileSync(join(transcripts, "clean.jsonl"), receivedLine({ text: "done" }));
    writeFileSync(join(results, "clean.json"), JSON.stringify([{ detail: "done" }], null, 2));
  });

  afterEach(() => {
    rmSync(root, { recursive: true });
  });

  it("names the offending files of every folder, quotes nothing, and exits 1", () => {
    writeFileSync(
      join(transcripts, "cut.jsonl"),
      streamedMessage(["jane.doe@mail.exam", "ple.org"]),
    );
    writeFileSync(
      join(results, "whole.json"),
      JSON.stringify([{ detail: MADE_UP_EMAIL }], null, 2),
    );

    const { status, output } = runCheck(transcripts, results);

    expect(status).toBe(1);
    expect(output).toContain(join(transcripts, "cut.jsonl"));
    expect(output).toContain(join(results, "whole.json"));
    expect(output).not.toContain("clean");
    expect(output).not.toContain("jane");
  });

  it("exits 0 when no file holds a secret", () => {
    expect(runCheck(transcripts, results)).toEqual({
      status: 0,
      output: "no secret found in 2 files\n",
    });
  });

  it("exits 1 when a folder has no file to check, and names it", () => {
    const empty = join(root, "empty");
    mkdirSync(empty);
    writeFileSync(join(empty, "notes.txt"), "nothing");

    const { status, output } = runCheck(transcripts, empty);

    expect(status).toBe(1);
    expect(output).toContain(`no file to check: ${empty}\n`);
    expect(output).not.toContain("no secret found");
  });

  it("exits 1 when it gets no folder", () => {
    expect(runCheck().status).toBe(1);
  });
});
