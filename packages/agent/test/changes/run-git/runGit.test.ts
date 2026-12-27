import { describe, expect, it, vi } from "vitest";

import { runGit } from "../../../src/changes/run-git.ts";
import { createRepository, temporaryHome } from "../../helpers.ts";

const signal = new AbortController().signal;

describe("runGit", () => {
  it("gives the exit code and the output, with its input", async () => {
    const run = await runGit(["hash-object", "--stdin"], { signal, input: Buffer.from("") });
    expect(run).toEqual({
      exitCode: 0,
      output: Buffer.from("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\n"),
      isCut: false,
    });
  });

  it("stops Git once the output is long enough", async () => {
    const run = await runGit(["help", "-a"], { signal, maxBytes: 10 });
    expect(run.output).toHaveLength(10);
    expect(run.isCut).toBe(true);
  });

  it("gives Git no variable of the agent, and ignores the user's configuration", async () => {
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "shepod.test");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "seen");
    const run = await runGit(["config", "--get", "shepod.test"], { signal });
    vi.unstubAllEnvs();
    expect(run).toMatchObject({ exitCode: 1, output: Buffer.from("") });
  });

  it("says that the time is over, or that there is no Git", async () => {
    await expect(runGit(["version"], { signal: AbortSignal.abort() })).rejects.toMatchObject({
      reason: "too_long",
    });
    vi.stubEnv("PATH", temporaryHome());
    await expect(runGit(["version"], { signal })).rejects.toMatchObject({ reason: "no_git" });
    vi.unstubAllEnvs();
  });

  it("gives the exit code of a command that fails", async () => {
    const folder = temporaryHome();
    createRepository(folder, {});
    const run = await runGit(["-C", folder, "rev-parse", "--verify", "--quiet", "none"], {
      signal,
    });
    expect(run.exitCode).toBe(1);
  });
});
