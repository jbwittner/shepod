import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findProcesses } from "../../processes.ts";

/** The command looked for, and the folder it runs in. */
const COMMAND = ["sleep", "60"];
const FOLDER = "/home/node/sessions/one";

describe("findProcesses", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "processes-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true });
  });

  /** Adds a process as Linux shows it in /proc: its arguments each end with a zero. */
  function addProcess(id: string, command: string[], folder: string): void {
    mkdirSync(join(root, id));
    writeFileSync(join(root, id, "cmdline"), command.map((part) => `${part}\0`).join(""));
    symlinkSync(folder, join(root, id, "cwd"));
  }

  it("gives the ids of the processes that run this command in this folder", () => {
    addProcess("12", COMMAND, FOLDER);
    addProcess("13", ["/usr/bin/sleep", "60"], FOLDER);

    expect(findProcesses(COMMAND, FOLDER, root).sort()).toEqual([12, 13]);
  });

  it("leaves out another folder, another command, and a shell that only names it", () => {
    addProcess("12", COMMAND, "/home/node/sessions/two");
    addProcess("13", ["sleep", "600"], FOLDER);
    addProcess("14", ["/bin/bash", "-lc", "sleep 60"], FOLDER);

    expect(findProcesses(COMMAND, FOLDER, root)).toEqual([]);
  });

  it("leaves out a process that has ended, and what is not a process", () => {
    addProcess("12", [], FOLDER);
    mkdirSync(join(root, "13"));
    addProcess("self", COMMAND, FOLDER);

    expect(findProcesses(COMMAND, FOLDER, root)).toEqual([]);
  });
});
