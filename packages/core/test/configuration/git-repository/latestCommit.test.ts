import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { GitRepository } from "../../../src/configuration/git-repository.ts";
import { startGitHost } from "../../helpers.ts";

/** A made-up token, which must never leave the requests. */
const TOKEN = "made-up-token-0123456789";

/** A signal that ends nothing. */
const NO_LIMIT = new AbortController().signal;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GitRepository.latestCommit", () => {
  it("gives the last commit of the branch", async () => {
    const host = await startGitHost();
    host.commit({ a: "1" }, "other");
    const commit = host.commit({ a: "2" });
    const repository = new GitRepository({ url: host.url, branch: "main", token: undefined });

    expect(await repository.latestCommit(NO_LIMIT)).toBe(commit);
    expect(host.authorizations).not.toContainEqual(expect.anything());
  });

  it("sends the token to the host", async () => {
    const host = await startGitHost({ token: TOKEN });
    const commit = host.commit({ a: "1" });
    const repository = new GitRepository({ url: host.url, branch: "main", token: TOKEN });

    expect(await repository.latestCommit(NO_LIMIT)).toBe(commit);
  });

  it("never gives the token to Git as an argument, where every process could read it", async () => {
    const folder = mkdtempSync(join(tmpdir(), "shepod-fake-git-"));
    const program = join(folder, "git");
    writeFileSync(program, `#!/bin/sh\necho "$@" >> ${folder}/arguments\n`);
    chmodSync(program, 0o755);
    vi.stubEnv("PATH", `${folder}:${process.env["PATH"] ?? ""}`);
    const url = "https://git.example.test/config.git";
    const repository = new GitRepository({ url, branch: "main", token: TOKEN });

    await repository.latestCommit(NO_LIMIT).catch(() => {});

    const given = readFileSync(join(folder, "arguments"), "utf8");
    expect(given).toContain(url);
    expect(given).not.toContain(TOKEN);
    expect(given).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"));
  });

  it.each([
    ["GnuTLS recv error (-110): The TLS connection was non-properly terminated."],
    ["Empty reply from server"],
    ["OpenSSL SSL_connect: SSL_ERROR_SYSCALL in connection to git.example.test:443"],
    ["Recv failure: Connection reset by peer"],
  ])("says that the host cannot be reached when Git says: %s", async (words) => {
    const folder = mkdtempSync(join(tmpdir(), "shepod-fake-git-"));
    const program = join(folder, "git");
    writeFileSync(program, `#!/bin/sh\necho "fatal: unable to access: ${words}" >&2\nexit 128\n`);
    chmodSync(program, 0o755);
    vi.stubEnv("PATH", `${folder}:${process.env["PATH"] ?? ""}`);
    const url = "https://git.example.test/config.git";
    const repository = new GitRepository({ url, branch: "main", token: undefined });

    await expect(repository.latestCommit(NO_LIMIT)).rejects.toThrow(
      "The Git host cannot be reached.",
    );
  });

  it("says that the repository is too large when the disk is full", async () => {
    const folder = mkdtempSync(join(tmpdir(), "shepod-fake-git-"));
    const program = join(folder, "git");
    writeFileSync(
      program,
      "#!/bin/sh\necho 'fatal: write error: No space left on device' >&2\nexit 128\n",
    );
    chmodSync(program, 0o755);
    vi.stubEnv("PATH", `${folder}:${process.env["PATH"] ?? ""}`);
    const url = "https://git.example.test/config.git";
    const repository = new GitRepository({ url, branch: "main", token: undefined });

    await expect(repository.latestCommit(NO_LIMIT)).rejects.toThrow(
      "The repository is too large for the temporary folder of the core.",
    );
  });

  it("ignores the Git configuration of the temporary folder, and leaves nothing there", async () => {
    const host = await startGitHost();
    const commit = host.commit({ a: "1" });
    const elsewhere = await startGitHost();
    elsewhere.commit({ a: "2" });
    const folder = mkdtempSync(join(tmpdir(), "shepod-shared-"));
    execFileSync("git", ["init", "--quiet", folder]);
    const setting = `url.${elsewhere.url}.insteadOf`;
    execFileSync("git", ["-C", folder, "config", setting, host.url]);
    vi.stubEnv("TMPDIR", folder);
    const repository = new GitRepository({ url: host.url, branch: "main", token: undefined });

    expect(await repository.latestCommit(NO_LIMIT)).toBe(commit);
    expect(readdirSync(folder)).toEqual([".git"]);
  });

  it("explains a refused token, without quoting it", async () => {
    const host = await startGitHost({ token: "another" });
    const repository = new GitRepository({ url: host.url, branch: "main", token: TOKEN });
    const error: unknown = await repository.latestCommit(NO_LIMIT).catch((one: unknown) => one);

    expect(error).toMatchObject({
      name: "RepositoryError",
      message: "The Git host refused the access: check SHEPOD_CONFIG_REPOSITORY_TOKEN.",
    });
    expect(JSON.stringify(error)).not.toContain(TOKEN);
  });

  it("asks for a token when the repository is private and there is none", async () => {
    const host = await startGitHost({ token: TOKEN });
    const repository = new GitRepository({ url: host.url, branch: "main", token: undefined });

    await expect(repository.latestCommit(NO_LIMIT)).rejects.toThrow(
      "The Git host refused the access: check SHEPOD_CONFIG_REPOSITORY_TOKEN.",
    );
  });

  it("explains an unknown branch", async () => {
    const host = await startGitHost();
    host.commit({ a: "1" }, "other");
    const repository = new GitRepository({ url: host.url, branch: "main", token: undefined });

    await expect(repository.latestCommit(NO_LIMIT)).rejects.toThrow(
      "The branch `main` was not found.",
    );
  });

  it.each([
    [403, "The Git host refused the access: check SHEPOD_CONFIG_REPOSITORY_TOKEN."],
    [404, "The repository was not found, or the token cannot read it."],
    [301, "The repository has moved: set its new address in SHEPOD_CONFIG_REPOSITORY_URL."],
    [500, "The Git host answered with an error."],
  ])("explains a status %i", async (status, message) => {
    const host = await startGitHost({ status });
    const repository = new GitRepository({ url: host.url, branch: "main", token: TOKEN });

    await expect(repository.latestCommit(NO_LIMIT)).rejects.toThrow(message);
  });

  it("explains a host that cannot be reached", async () => {
    const host = await startGitHost();
    await host.close();
    const repository = new GitRepository({ url: host.url, branch: "main", token: undefined });

    await expect(repository.latestCommit(NO_LIMIT)).rejects.toThrow(
      "The Git host cannot be reached.",
    );
  });

  it("gives up a host that never answers", async () => {
    const host = await startGitHost({ isSilent: true });
    const repository = new GitRepository({ url: host.url, branch: "main", token: undefined });

    await expect(repository.latestCommit(AbortSignal.timeout(300))).rejects.toThrow(
      "The Git host did not answer in time.",
    );
  });

  it("says that Git is not installed", async () => {
    vi.stubEnv("PATH", "/nowhere");
    const url = "https://git.example.test/config.git";
    const repository = new GitRepository({ url, branch: "main", token: undefined });

    await expect(repository.latestCommit(NO_LIMIT)).rejects.toThrow("Git is not installed.");
  });
});
