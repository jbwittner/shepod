import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listFilesWithSecrets } from "../../secrets.ts";
import { line, textBlock } from "../helpers.ts";

describe("listFilesWithSecrets", () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "recordings-"));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  it("names only the recordings that hold a secret", () => {
    writeFileSync(join(folder, "clean.jsonl"), line({ result: "done" }));
    writeFileSync(join(folder, "split.jsonl"), textBlock(0, ["jane@exam", "ple.org"]));
    writeFileSync(join(folder, "notes.log"), "jane@example.org");

    expect(listFilesWithSecrets(folder, undefined)).toEqual(["split.jsonl"]);
  });

  it("is empty for a folder of clean recordings", () => {
    writeFileSync(join(folder, "clean.jsonl"), line({ result: "done" }));

    expect(listFilesWithSecrets(folder, undefined)).toEqual([]);
  });
});
