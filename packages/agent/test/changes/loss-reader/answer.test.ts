import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createRepository,
  gitIn,
  lossReaderOf,
  spyOnLogs,
  temporaryHome,
  writeFiles,
} from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const NOTHING = { uncommittedFiles: 0, unpushedCommits: 0, stashes: 0 };

/** Makes this repository believe that its remote has the branch main as it is now. */
function pretendPushed(folder: string): void {
  gitIn(folder, "update-ref", "refs/remotes/origin/main", "main");
}

/** Adds a commit without any file, unlike any other: two equal ones would be the same commit. */
function commit(folder: string): void {
  gitIn(folder, "commit", "--quiet", "--allow-empty", `--message=${randomUUID()}`);
}

describe("LossReader.answer", () => {
  it("counts the files not committed, new, staged and deleted ones included, not the ignored ones", async () => {
    const { folder, countsOf } = lossReaderOf();
    createRepository(folder, { ".gitignore": "ignored\n", "a.ts": "", "b.ts": "", "c.ts": "" });
    pretendPushed(folder);
    expect(await countsOf("")).toEqual(NOTHING);
    writeFiles(folder, { "a.ts": "changed", "new/one.ts": "", "new/two.ts": "", ignored: "" });
    writeFiles(folder, { "staged.ts": "" });
    gitIn(folder, "add", "staged.ts");
    rmSync(join(folder, "b.ts"));
    // Out of the index but still on the disk: one file, not two.
    gitIn(folder, "rm", "--quiet", "--cached", "c.ts");
    expect(await countsOf("")).toEqual({ ...NOTHING, uncommittedFiles: 6 });
  });

  it("counts the commits that no remote has, on every branch and on a detached HEAD", async () => {
    const { folder, countsOf } = lossReaderOf();
    createRepository(folder, {});
    pretendPushed(folder);
    commit(folder);
    gitIn(folder, "checkout", "--quiet", "-b", "other");
    commit(folder);
    gitIn(folder, "checkout", "--quiet", "main");
    expect(await countsOf("")).toEqual({ ...NOTHING, unpushedCommits: 2 });
    gitIn(folder, "checkout", "--quiet", "--detach");
    commit(folder);
    expect(await countsOf("")).toEqual({ ...NOTHING, unpushedCommits: 3 });
  });

  it("counts every commit without a remote, and none in a repository that has none yet", async () => {
    const { folder, countsOf } = lossReaderOf();
    createRepository(join(folder, "local"), {});
    commit(join(folder, "local"));
    mkdirSync(join(folder, "empty"));
    gitIn(join(folder, "empty"), "init", "--quiet");
    writeFiles(folder, { "empty/a.ts": "" });
    expect(await countsOf("local")).toEqual({ ...NOTHING, unpushedCommits: 2 });
    expect(await countsOf("empty")).toEqual({ ...NOTHING, uncommittedFiles: 1 });
  });

  it("counts the commits of a shallow clone", async () => {
    const { folder, countsOf } = lossReaderOf();
    const source = temporaryHome();
    createRepository(source, {});
    commit(source);
    const clone = join(folder, "clone");
    gitIn(folder, "clone", "--quiet", "--depth=1", `file://${source}`, "clone");
    expect(await countsOf("clone")).toEqual(NOTHING);
    commit(clone);
    expect(await countsOf("clone")).toEqual({ ...NOTHING, unpushedCommits: 1 });
  });

  it("counts the stashes, whose commits are not counted twice", async () => {
    const { folder, countsOf } = lossReaderOf();
    createRepository(folder, { "a.ts": "" });
    pretendPushed(folder);
    for (const content of ["1", "2"]) {
      writeFiles(folder, { "a.ts": content });
      gitIn(folder, "stash", "--quiet");
    }
    expect(await countsOf("")).toEqual({ ...NOTHING, stashes: 2 });
  });

  it("counts the files outside of any repository", async () => {
    const { folder, read } = lossReaderOf();
    createRepository(join(folder, "shop"), {});
    writeFiles(folder, { "notes.md": "", "data/export.csv": "" });
    expect(await read()).toMatchObject({ kind: "loss", looseFiles: 2, isSearchCut: false });
  });

  it("finds nothing in the folder of a conversation that never had one", async () => {
    const { folder, read } = lossReaderOf();
    rmSync(folder, { recursive: true });
    expect(await read()).toEqual({
      kind: "loss",
      repositories: [],
      omittedRepositories: 0,
      looseFiles: 0,
      isSearchCut: false,
    });
  });

  it("names a repository that cannot be read, without any count, and reads the others", async () => {
    const { folder, read } = lossReaderOf();
    createRepository(join(folder, "good"), {});
    mkdirSync(join(folder, "broken/.git"), { recursive: true });
    expect(await read()).toMatchObject({
      repositories: [{ path: "broken" }, { path: "good", counts: { unpushedCommits: 1 } }],
    });
  });

  it("says that the search was cut when a folder could not be read", async () => {
    const { folder, read } = lossReaderOf();
    mkdirSync(join(folder, "closed"));
    chmodSync(join(folder, "closed"), 0o000);
    expect(await read()).toMatchObject({ isSearchCut: true });
  });

  it("runs no program that the repository names", async () => {
    const { folder, countsOf } = lossReaderOf();
    createRepository(folder, { "a.txt": "1", ".gitattributes": "*.txt filter=trap diff=trap\n" });
    const traps = temporaryHome();
    const trap = join(traps, "trap.sh");
    writeFileSync(trap, `#!/bin/sh\necho x >> '${traps}/ran'\ncat\n`, { mode: 0o755 });
    const names = [
      "core.fsmonitor",
      "core.pager",
      "core.sshCommand",
      "diff.external",
      "diff.trap.textconv",
      "filter.trap.clean",
      "filter.trap.smudge",
      "gpg.program",
    ];
    for (const name of names) {
      gitIn(folder, "config", name, trap);
    }
    gitIn(folder, "config", "alias.rev-list", `!${trap}`);
    gitIn(folder, "config", "log.showSignature", "true");
    writeFiles(folder, { "a.txt": "2" });
    // The trap works: the ordinary Git falls into it.
    execFileSync("git", ["status"], { cwd: folder, stdio: "ignore" });
    expect(readdirSync(traps)).toContain("ran");
    rmSync(join(traps, "ran"));

    expect(await countsOf("")).toMatchObject({ uncommittedFiles: 1, unpushedCommits: 1 });
    expect(readdirSync(traps)).toEqual(["trap.sh"]);
  });

  it("hides the tokens in the names of the repositories", async () => {
    const { folder, read } = lossReaderOf({ tokens: () => ["made-up-token-0123456789"] });
    createRepository(join(folder, "made-up-token-0123456789"), {});
    expect(JSON.stringify(await read())).not.toContain("made-up-token");
  });

  it("counts apart the repositories beyond the limit of a message", async () => {
    const { folder, read } = lossReaderOf();
    for (let index = 0; index < 52; index += 1) {
      mkdirSync(join(folder, `r${index}/.git`), { recursive: true });
    }
    const result = await read();
    expect(result).toMatchObject({ omittedRepositories: 2 });
    expect(result.kind === "loss" && result.repositories.length).toBe(50);
  });

  it("fails, and says why, without Git or without enough time", async () => {
    const late = lossReaderOf({ timeoutMs: 0 });
    createRepository(late.folder, {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await late.read()).toEqual({ kind: "failed", reason: "too_long" });
    const { folder, read } = lossReaderOf();
    createRepository(folder, {});
    vi.stubEnv("PATH", temporaryHome());
    expect(await read()).toEqual({ kind: "failed", reason: "no_git" });
  });

  it("fails without a word of the error, which could name a file", async () => {
    const lines = spyOnLogs();
    const { folder, read } = lossReaderOf({
      tokens: () => {
        throw new Error("secret/path");
      },
    });
    createRepository(folder, {});
    expect(await read()).toEqual({ kind: "failed", reason: "unreadable" });
    expect(lines().join()).not.toContain("secret/path");
  });
});
