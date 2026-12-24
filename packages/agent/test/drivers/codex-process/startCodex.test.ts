import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createStartCodex } from "../../../src/drivers/codex-process.ts";
import { codexArguments } from "../../../src/drivers/codex-settings.ts";
import {
  type InspectedCodex,
  isRunning,
  spyOnLogs,
  startCodexProgram,
  temporaryHome,
  writeCodexProgram,
} from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StartCodex", () => {
  it("initializes Codex with the experimental API, before anything else", async () => {
    const { inspected } = await startCodexProgram();
    expect(inspected.received).toEqual([
      {
        method: "initialize",
        params: {
          clientInfo: { name: "shepod", title: null, version: "0.0.0" },
          capabilities: { experimentalApi: true, requestAttestation: false },
        },
      },
      { method: "initialized" },
    ]);
  });

  it("gives Codex its settings, its home as folder, and no variable that could divert it", async () => {
    const home = temporaryHome();
    const startCodex = createStartCodex({
      environment: { ...process.env, CODEX_HOME: "/other", OPENAI_BASE_URL: "x", SHEPOD_X: "x" },
      program: writeCodexProgram(),
    });
    const codex = await startCodex(home);
    const inspected = (await codex.client.request("inspect", {})) as InspectedCodex;
    await codex.close();
    expect(inspected.arguments).toEqual(codexArguments());
    expect(inspected.folder).toBe(realpathSync(home));
    expect(inspected.environment.HOME).toBe(home);
    expect(inspected.environment.PATH).toBe(process.env.PATH);
    const names = Object.keys(inspected.environment);
    expect(names.filter((name) => /^(CODEX|OPENAI|SHEPOD|CLAUDE_CODE)_/.test(name))).toEqual([]);
  });

  it("adds what a check gives, after the settings and after the filter", async () => {
    const settings = { "features.goals": "true" };
    const startCodex = createStartCodex({
      environment: { CODEX_REFRESH_TOKEN_URL_OVERRIDE: "elsewhere" },
      settings,
      extraEnvironment: { CODEX_REFRESH_TOKEN_URL_OVERRIDE: "http://127.0.0.1" },
      program: writeCodexProgram(),
    });
    const codex = await startCodex(temporaryHome());
    const inspected = (await codex.client.request("inspect", {})) as InspectedCodex;
    await codex.close();
    expect(inspected.arguments).toEqual(codexArguments(settings));
    expect(inspected.environment).toHaveProperty(
      "CODEX_REFRESH_TOKEN_URL_OVERRIDE",
      "http://127.0.0.1",
    );
  });

  it("writes the configuration before each start", async () => {
    const home = temporaryHome();
    const startCodex = createStartCodex({
      environment: process.env,
      program: writeCodexProgram({ initialize: "refuses" }),
    });
    await expect(startCodex(home)).rejects.toThrow("not today");
    const config = readFileSync(join(home, ".codex", "config.toml"), "utf8");
    expect(config).toContain("# Written by Shepod at each start.");
  });

  it("does not start Codex when its .env cannot be set aside", async () => {
    spyOnLogs();
    const home = temporaryHome();
    const folder = join(home, ".codex");
    mkdirSync(folder);
    writeFileSync(join(folder, ".env"), "A=1\n");
    chmodSync(folder, 0o500);
    const startCodex = createStartCodex({
      environment: process.env,
      program: writeCodexProgram({ initialize: "ends" }),
    });
    // The program would have it reject with "codex ended during initialize".
    await expect(startCodex(home)).rejects.toThrow(/EACCES.*rename .*\/\.env'/);
  });

  it("rejects when Codex ends before it is initialized", async () => {
    spyOnLogs();
    const startCodex = createStartCodex({
      environment: process.env,
      program: writeCodexProgram({ initialize: "ends" }),
    });
    await expect(startCodex(temporaryHome())).rejects.toThrow("codex ended during initialize");
  });

  it("rejects when the process cannot be created", async () => {
    const lines = spyOnLogs();
    vi.spyOn(process, "execPath", "get").mockReturnValue(join(temporaryHome(), "missing"));
    const startCodex = createStartCodex({ environment: {}, program: "codex.mjs" });
    await expect(startCodex(temporaryHome())).rejects.toThrow("codex ended during initialize");
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("ENOENT");
  });

  it("resolves ended when Codex ends by itself, with its last answer given and its group killed", async () => {
    const lines = spyOnLogs();
    const { codex, inspected } = await startCodexProgram();
    const lost = codex.client.request("turn/start", {});
    const failure = expect(lost).rejects.toThrow("codex ended during turn/start");
    expect(await codex.client.request("end", {})).toBe("last words");
    await failure;
    await codex.ended;
    await vi.waitFor(() => {
      expect(isRunning(inspected.childId)).toBe(false);
    });
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('"exitCode":3');
    expect(lines()[0]).not.toContain("secret");
  });

  it("kills a Codex whose line has no end", async () => {
    spyOnLogs();
    const { codex, inspected } = await startCodexProgram();
    await expect(codex.client.request("flood", {})).rejects.toThrow("codex ended during flood");
    await codex.ended;
    expect(isRunning(inspected.processId)).toBe(false);
  });

  it("runs the launcher of the package that it depends on, with this Node", async () => {
    spyOnLogs();
    const home = temporaryHome();
    // In place of Node: it writes the program that it is given, and never starts it.
    const node = join(temporaryHome(), "node");
    writeFileSync(node, '#!/bin/sh\nprintf %s "$1" > "$HOME/program"\n', { mode: 0o755 });
    vi.spyOn(process, "execPath", "get").mockReturnValue(node);
    const startCodex = createStartCodex({ environment: process.env });
    await expect(startCodex(home)).rejects.toThrow("codex ended during initialize");
    const program = readFileSync(join(home, "program"), "utf8");
    expect(program).toMatch(/@openai\/codex\/bin\/codex\.js$/);
    expect(existsSync(program)).toBe(true);
  });

  it("does not wait for a program out of the group that holds the output", async () => {
    spyOnLogs();
    const { codex, inspected } = await startCodexProgram({ childLeavesGroup: true });
    await codex.client.request("end", {});
    await codex.ended;
    expect(isRunning(inspected.childId)).toBe(true);
  });
});
