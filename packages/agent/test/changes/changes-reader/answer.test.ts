import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { CHANGED_FILES_MAX, DIFF_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";
import { describe, expect, it, vi } from "vitest";

import {
  changesReaderOf,
  createRepository,
  diffTextOf,
  gitIn,
  repositoriesOf,
  temporaryHome,
  writeFiles,
} from "../../helpers.ts";

/** Sets a trap in each place where a repository can name a program; gives the programs that ran since. */
function setTraps(folder: string): () => string[] {
  const traps = temporaryHome();

  /** Writes a program that leaves its name behind, then does this. */
  function program(name: string, body: string): string {
    const path = join(traps, `${name}.sh`);
    writeFileSync(path, `#!/bin/sh\necho x >> '${traps}/${name}.ran'\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  const settings: Record<string, string> = {
    "core.fsmonitor": program("fsmonitor", "printf '/\\0'"),
    "core.hooksPath": join(traps, "hooks"),
    "diff.external": program("external", ":"),
    "diff.trap.textconv": program("textconv", 'cat "$1"'),
    "filter.trap.clean": program("clean", "cat"),
    "filter.served.process": program("process", "exit 1"),
    "core.sshCommand": program("ssh", "exit 1"),
    "core.pager": program("pager", "cat"),
  };
  for (const [name, value] of Object.entries(settings)) {
    gitIn(folder, "config", name, value);
  }
  mkdirSync(join(traps, "hooks"));
  const hook = readFileSync(program("hook", ":"));
  writeFileSync(join(traps, "hooks/post-index-change"), hook, { mode: 0o755 });
  writeFiles(folder, {
    ".gitattributes": "*.txt diff=trap\n*.filtered filter=trap\n*.served filter=served\n",
  });

  return () => {
    const ran = readdirSync(traps).filter((name) => name.endsWith(".ran"));
    for (const name of ran) {
      unlinkSync(join(traps, name));
    }
    return ran.map((name) => name.replace(".ran", "")).sort();
  };
}

/** The digest of every file of a repository's own folder. */
function digestOfGit(folder: string): string {
  const command = "find .git -type f -exec shasum {} + | sort";
  return execFileSync("sh", ["-c", command], { cwd: folder }).toString();
}

/** Time limit of the test that starts dozens of Git, on a busy machine. */
const MANY_GITS_TIMEOUT_MS = 30_000;

describe("ChangesReader.answer", () => {
  it(
    "runs no program that the repository or its submodule names, and changes nothing in it",
    async () => {
      const { folder, list, diff } = changesReaderOf();
      createRepository(folder, { "a.txt": "a\n", "b.filtered": "b\n", "c.served": "c\n" });
      createRepository(join(folder, "module"), { "a.txt": "a\n", "b.filtered": "b\n" });
      gitIn(folder, "add", "module");
      gitIn(folder, "commit", "--quiet", "--message=Module");
      const ranPrograms = [setTraps(folder), setTraps(join(folder, "module"))];
      const changed = { "a.txt": "a\n2\n", "b.filtered": "b\n2\n", "c.served": "c\n2\n" };
      writeFiles(folder, { ...changed, "new.filtered": "new\n" });
      writeFiles(join(folder, "module"), changed);
      // The traps work: the ordinary Git falls into them.
      gitIn(folder, "diff", "HEAD");
      gitIn(folder, "diff", "--no-ext-diff", "HEAD");
      gitIn(folder, "status");
      const [ofFolder, ofModule] = ranPrograms.map((ran) => ran());
      expect(ofFolder).toEqual(["clean", "external", "fsmonitor", "hook", "process", "textconv"]);
      expect(ofModule).toContain("fsmonitor");
      const before = digestOfGit(folder);

      const repositories = repositoriesOf(await list());
      for (const { path, files } of repositories) {
        for (const file of files) {
          expect(diffTextOf(await diff(file.path, path))).toContain("@@");
        }
      }

      expect(repositories.map(({ path, files }) => [path, files.length])).toEqual([
        ["", 5],
        ["module", 4],
      ]);
      expect(ranPrograms.map((ran) => ran())).toEqual([[], []]);
      expect(digestOfGit(folder)).toBe(before);
    },
    MANY_GITS_TIMEOUT_MS,
  );

  it("lists what differs from origin, and tells what is not committed", async () => {
    const { folder, list } = changesReaderOf();
    createRepository(folder, {
      ".gitignore": "ignored\n",
      "committed.ts": "1\n",
      "gone.ts": "1\n2\n",
      "both.ts": "1\n",
      "same.ts": "1\n",
    });
    gitIn(folder, "update-ref", "refs/remotes/origin/main", "HEAD");
    gitIn(folder, "checkout", "--quiet", "-b", "fix");
    writeFiles(folder, { "committed.ts": "1\n2\n", "both.ts": "2\n" });
    gitIn(folder, "commit", "--quiet", "--all", "--message=Second");
    rmSync(join(folder, "gone.ts"));
    writeFiles(folder, { "both.ts": "3\n", "dir/new.ts": "1\n2\n3\n", ignored: "" });

    expect(repositoriesOf(await list())).toEqual([
      {
        path: "",
        branch: "fix",
        base: "origin/main",
        comparedWith: "origin",
        files: [
          {
            path: "both.ts",
            kind: "modified",
            isUncommitted: true,
            lines: { added: 1, deleted: 1 },
          },
          {
            path: "committed.ts",
            kind: "modified",
            isUncommitted: false,
            lines: { added: 1, deleted: 0 },
          },
          {
            path: "dir/new.ts",
            kind: "added",
            isUncommitted: true,
            lines: { added: 3, deleted: 0 },
          },
          {
            path: "gone.ts",
            kind: "deleted",
            isUncommitted: true,
            lines: { added: 0, deleted: 2 },
          },
        ],
        omittedFiles: 0,
      },
    ]);
  });

  it("gives a folder without a repository, and one that does not exist yet", async () => {
    const { folder, list } = changesReaderOf();
    writeFiles(folder, { "notes.md": "" });
    const empty = {
      kind: "list",
      repositories: [],
      omittedRepositories: 0,
      looseFiles: ["notes.md"],
      omittedLooseFiles: 0,
      isSearchCut: false,
    };
    expect(await list()).toEqual(empty);
    rmSync(folder, { recursive: true });
    expect(await list()).toEqual({ ...empty, looseFiles: [] });
  });

  it("gives each repository, with a broken one, and a nested one that has no commit", async () => {
    const { folder, list, diff } = changesReaderOf();
    createRepository(join(folder, "good"), { "a.ts": "1\n" });
    writeFiles(folder, { "good/a.ts": "2\n", "broken/.git/config": "[", "good/new/b.ts": "1\n" });
    gitIn(join(folder, "good/new"), "init", "--quiet", "--initial-branch=start");

    const repositories = repositoriesOf(await list());
    expect(repositories).toEqual([
      { path: "broken", files: [], omittedFiles: 0 },
      {
        path: "good",
        branch: "main",
        comparedWith: "last_commit",
        files: [expect.objectContaining({ path: "a.ts" })],
        omittedFiles: 0,
      },
      {
        path: "good/new",
        branch: "start",
        comparedWith: "nothing",
        files: [expect.objectContaining({ path: "b.ts", kind: "added" })],
        omittedFiles: 0,
      },
    ]);
    expect(diffTextOf(await diff("b.ts", "good/new"))).toContain("+1");
    expect(await diff("a.ts", "broken")).toEqual({ kind: "failed", reason: "unreadable" });
  });

  it("reads a linked worktree, a detached commit and a repository of the other format", async () => {
    const { folder, list } = changesReaderOf();
    createRepository(join(folder, "a"), { "a.ts": "1\n" });
    gitIn(join(folder, "a"), "worktree", "add", "--quiet", "--detach", "../b");
    writeFiles(folder, { "b/a.ts": "2\n" });
    mkdirSync(join(folder, "c"));
    gitIn(join(folder, "c"), "init", "--quiet", "--object-format=sha256");
    writeFiles(folder, { "c/a.ts": "1\n" });
    gitIn(join(folder, "c"), "add", "--all");
    gitIn(join(folder, "c"), "commit", "--quiet", "--message=First");
    writeFiles(folder, { "c/a.ts": "2\n", "c/b.ts": "2\n" });

    const repositories = repositoriesOf(await list());
    expect(repositories.map(({ path, files }) => [path, files.map((file) => file.path)])).toEqual([
      ["a", []],
      ["b", ["a.ts"]],
      ["c", ["a.ts", "b.ts"]],
    ]);
    expect(repositories[1]).not.toHaveProperty("branch");
  });

  it("sees a change of the same size made in the same second as the last git add", async () => {
    const { folder, list } = changesReaderOf();
    createRepository(folder, { "a.ts": "aaa\n" });
    const file = join(folder, "a.ts");
    const second = new Date("2026-01-01T00:00:00Z");
    gitIn(folder, "update-index", "--refresh");
    utimesSync(file, second, second);
    gitIn(folder, "add", "a.ts");
    writeFileSync(file, "bbb\n");
    utimesSync(file, second, second);
    utimesSync(join(folder, ".git/index"), second, second);
    expect(repositoriesOf(await list())[0]?.files).toMatchObject([{ path: "a.ts" }]);
  });

  it("takes strange names literally, and shows a link without following it", async () => {
    const { folder, list, diff } = changesReaderOf();
    createRepository(folder, { "a.ts": "1\n" });
    const names = [":(glob)*", "-n", "a b", "é.ts", "new\nline"];
    writeFiles(folder, Object.fromEntries(names.map((name) => [name, `content of ${name}\n`])));
    symlinkSync("/etc/hosts", join(folder, "link"));
    // Taken as a pattern, the first name would give this file too.
    writeFiles(folder, { "a.ts": "2\n" });

    const files = repositoriesOf(await list())[0]?.files ?? [];
    expect(files.map((file) => file.path).sort()).toEqual([...names, "a.ts", "link"].sort());
    for (const name of names) {
      const text = diffTextOf(await diff(name));
      expect(text.match(/^diff --git/gm)).toHaveLength(1);
      expect(text).toContain(`+content of ${name.split("\n")[0] ?? ""}`);
    }
    expect(diffTextOf(await diff("link"))).toContain("+/etc/hosts\n\\ No newline");
  });

  it("tells a binary file, an empty one, and one in conflict", async () => {
    const { folder, list, diff } = changesReaderOf();
    createRepository(folder, { "a.ts": "1\n" });
    gitIn(folder, "checkout", "--quiet", "-b", "other");
    writeFiles(folder, { "a.ts": "2\n" });
    gitIn(folder, "commit", "--quiet", "--all", "--message=Other");
    gitIn(folder, "checkout", "--quiet", "main");
    writeFiles(folder, { "a.ts": "3\n" });
    gitIn(folder, "commit", "--quiet", "--all", "--message=Mine");
    expect(() => gitIn(folder, "merge", "other")).toThrow();
    writeFiles(folder, { "image.png": "\0\0", empty: "" });

    expect(repositoriesOf(await list())[0]?.files).toEqual([
      expect.objectContaining({ path: "a.ts", kind: "modified" }),
      { path: "empty", kind: "added", isUncommitted: true, lines: { added: 0, deleted: 0 } },
      { path: "image.png", kind: "added", isUncommitted: true },
    ]);
    expect(diffTextOf(await diff("a.ts"))).toContain("+<<<<<<<");
    expect(diffTextOf(await diff("empty"))).toContain("new file mode");
  });

  it("gives no diff of a file that is ignored, unchanged, or outside of the repositories found", async () => {
    const { folder, diff } = changesReaderOf();
    createRepository(join(folder, "shop"), { ".gitignore": ".env\n", "a.ts": "1\n" });
    createRepository(join(folder, "../secret"), { "auth.json": "1\n" });
    writeFiles(folder, { "shop/.env": "SECRET=1\n", "../secret/auth.json": "2\n" });
    expect(await diff(".env", "shop")).toEqual({ kind: "diff", text: "", isCut: false });
    expect(await diff("a.ts", "shop")).toEqual({ kind: "diff", text: "", isCut: false });
    const notFound = { kind: "failed", reason: "not_found" };
    expect(await diff("auth.json", "../secret")).toEqual(notFound);
    expect(await diff("auth.json", "shop/../../secret")).toEqual(notFound);
    expect(await diff("a\0b", "shop")).toEqual(notFound);
    expect(await diff("../../secret/auth.json", "shop")).toMatchObject({ kind: "failed" });
  });

  it("counts the files that it leaves out", async () => {
    const { folder, list } = changesReaderOf();
    const names = Array.from({ length: CHANGED_FILES_MAX }, (_, index) => `file-${index}`);
    const files = Object.fromEntries(names.map((name) => [name, ""]));
    createRepository(join(folder, "a"), {});
    createRepository(join(folder, "b"), {});
    writeFiles(join(folder, "a"), { ...files, "one-more": "" });
    writeFiles(join(folder, "b"), { "last-one": "" });
    const [first, second] = repositoriesOf(await list());
    expect(first?.files).toHaveLength(CHANGED_FILES_MAX);
    expect(first?.omittedFiles).toBe(1);
    expect(second).toMatchObject({ files: [], omittedFiles: 1 });
  });

  it("keeps the longest list under the largest message that the core takes", async () => {
    const { folder, list } = changesReaderOf();
    createRepository(folder, {});
    // Each of these characters takes six bytes in JSON.
    const long = `${"\u0001".repeat(200)}/`.repeat(4);
    const names = Array.from({ length: 400 }, (_, index) => `${long}${index}`);
    writeFiles(folder, Object.fromEntries(names.map((name) => [name, ""])));
    const result = await list();
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(1024 * 1024 - 1024);
    const [repository] = repositoriesOf(result);
    expect(repository?.files.length).toBeGreaterThan(50);
    expect((repository?.files.length ?? 0) + (repository?.omittedFiles ?? 0)).toBe(400);
  });

  it("cuts a very large diff at the end of a line, and a very long line anywhere", async () => {
    const { folder, diff } = changesReaderOf();
    createRepository(folder, {});
    writeFiles(folder, { lines: "0123456789\n".repeat(100_000), line: "x".repeat(2_000_000) });
    const lines = await diff("lines");
    expect(lines).toMatchObject({ kind: "diff", isCut: true });
    expect(diffTextOf(lines).length).toBeLessThanOrEqual(DIFF_TEXT_MAX_LENGTH);
    expect(diffTextOf(lines)).toMatch(/\+0123456789$/);
    const line = await diff("line");
    expect(line).toMatchObject({ kind: "diff", isCut: true });
    expect(diffTextOf(line)).toHaveLength(DIFF_TEXT_MAX_LENGTH);
  });

  it("hides the tokens of now, even one in the middle of the cut", async () => {
    const token = "made-up-token-0123456789-0123456789";
    let tokens: string[] = [];
    const { folder, diff } = changesReaderOf({ tokens: () => tokens });
    createRepository(folder, {});
    writeFiles(folder, {
      a: `key=${token}\n`,
      b: "x".repeat(DIFF_TEXT_MAX_LENGTH).replace(/x{200}$/, token.repeat(6)),
    });
    tokens = [token];
    expect(diffTextOf(await diff("a"))).toContain("+key=<token>");
    expect(diffTextOf(await diff("b"))).not.toContain(token.slice(0, 16));
  });

  it("gives up when the time is over, without its words, and answers the next request", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { folder, list } = changesReaderOf({ timeoutMs: 0 });
    createRepository(folder, {});
    expect(await list()).toEqual({ kind: "failed", reason: "too_long" });
    expect(await list()).toEqual({ kind: "failed", reason: "too_long" });
  });

  it("says that Git is missing", async () => {
    const { folder, list } = changesReaderOf();
    createRepository(folder, {});
    vi.stubEnv("PATH", temporaryHome());
    expect(await list()).toEqual({ kind: "failed", reason: "no_git" });
    vi.unstubAllEnvs();
  });
});
