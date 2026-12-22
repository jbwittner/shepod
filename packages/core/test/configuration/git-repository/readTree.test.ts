import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GitRepository } from "../../../src/configuration/git-repository.ts";
import { type GitHost, startGitHost } from "../../helpers.ts";

/** A signal that ends nothing. */
const NO_LIMIT = new AbortController().signal;

/** The folder of this test's temporary files, to see what is left there. */
let temporary = "";

/** The repository of this host. */
function repositoryOf(host: GitHost): GitRepository {
  return new GitRepository({ url: host.url, branch: "main", token: undefined });
}

beforeEach(() => {
  temporary = mkdtempSync(join(tmpdir(), "shepod-test-"));
  vi.stubEnv("TMPDIR", temporary);
});

afterEach(() => {
  vi.unstubAllEnvs();
  // Whatever happened, no copy of the repository stays on the disk.
  const copies = readdirSync(temporary).filter((name) => name.startsWith("shepod-config-"));
  expect(copies).toEqual([]);
});

describe("GitRepository.readTree", () => {
  it("lists every entry of the last commit, and reads the contents asked for", async () => {
    const host = await startGitHost();
    host.commit({ old: "gone" });
    const commit = host.commit({
      "a b/é.txt": "Été\n",
      "image.png": Buffer.from([0, 255, 10, 13]),
      "run.sh": { script: "#!/bin/sh\n" },
      link: { link: "/etc/passwd" },
      vendor: { submodule: true },
      empty: "",
    });

    const read = await repositoryOf(host).readTree(NO_LIMIT, async (given, tree) => {
      const files = tree.files.filter((file) => file.kind === "file");
      const contents = await tree.read(files);
      return { given, tree, contents: files.map((file, index) => [file.path, contents[index]]) };
    });

    expect(read.given).toBe(commit);
    expect(
      read.tree.files.map(({ path, kind, isExecutable, size }) => [path, kind, isExecutable, size]),
    ).toEqual([
      ["a b/é.txt", "file", false, 6],
      ["empty", "file", false, 0],
      ["image.png", "file", false, 4],
      ["link", "link", false, 11],
      ["run.sh", "file", true, 10],
      ["vendor", "submodule", false, 0],
    ]);
    expect(Object.fromEntries(read.contents)).toEqual({
      "a b/é.txt": Buffer.from("Été\n"),
      "image.png": Buffer.from([0, 255, 10, 13]),
      "run.sh": Buffer.from("#!/bin/sh\n"),
      empty: Buffer.alloc(0),
    });
  });

  it("reads nothing when no file is asked for", async () => {
    const host = await startGitHost();
    host.commit({ a: "1" });

    expect(await repositoryOf(host).readTree(NO_LIMIT, (_commit, tree) => tree.read([]))).toEqual(
      [],
    );
  });

  it("rejects with the error of the work", async () => {
    const host = await startGitHost();
    host.commit({ a: "1" });
    const work = (): Promise<void> => Promise.reject(new Error("broken"));

    await expect(repositoryOf(host).readTree(NO_LIMIT, work)).rejects.toThrow("broken");
  });

  it("explains an unknown branch", async () => {
    const host = await startGitHost();
    host.commit({ a: "1" }, "other");

    await expect(repositoryOf(host).readTree(NO_LIMIT, () => Promise.resolve())).rejects.toThrow(
      "The branch `main` was not found.",
    );
  });

  it("gives up a host that never answers", async () => {
    const host = await startGitHost({ isSilent: true });

    await expect(
      repositoryOf(host).readTree(AbortSignal.timeout(300), () => Promise.resolve()),
    ).rejects.toThrow("The Git host did not answer in time.");
  });

  it("reads a repository whose identifiers are SHA-256", async () => {
    const host = await startGitHost({}, "sha256");
    const commit = host.commit({ a: "1" });
    const repository = repositoryOf(host);

    expect(await repository.latestCommit(NO_LIMIT)).toBe(commit);
    expect(await repository.readTree(NO_LIMIT, (given) => Promise.resolve(given))).toBe(commit);
  });
});
