import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createStartCodex } from "../../../src/drivers/codex-process.ts";
import { codexArguments, CodexMachineSettingsError } from "../../../src/drivers/codex-settings.ts";
import {
  type InspectedCodex,
  isRunning,
  NO_MACHINE_FOLDER,
  spyOnLogs,
  startCodexProgram,
  temporaryHome,
  writeCodexProgram,
} from "../../helpers.ts";

// The real functions, which a test may replace for one call.
vi.mock("node:child_process", { spy: true });
vi.mock("node:fs", { spy: true });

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
      machineFolder: NO_MACHINE_FOLDER,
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
      machineFolder: NO_MACHINE_FOLDER,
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
      machineFolder: NO_MACHINE_FOLDER,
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
      machineFolder: NO_MACHINE_FOLDER,
      program: writeCodexProgram({ initialize: "ends" }),
    });
    // The program would have it reject with "codex ended during initialize".
    await expect(startCodex(home)).rejects.toThrow(/EACCES.*rename .*\/\.env'/);
  });

  it("rejects when Codex ends before it is initialized", async () => {
    spyOnLogs();
    const startCodex = createStartCodex({
      environment: process.env,
      machineFolder: NO_MACHINE_FOLDER,
      program: writeCodexProgram({ initialize: "ends" }),
    });
    await expect(startCodex(temporaryHome())).rejects.toThrow("codex ended during initialize");
  });

  it("gives the start up at once when it is aborted, and leaves no process", async () => {
    const lines = spyOnLogs();
    const home = temporaryHome();
    const startCodex = createStartCodex({
      environment: process.env,
      machineFolder: NO_MACHINE_FOLDER,
      program: writeCodexProgram({ initialize: "hangs" }),
    });
    const abort = new AbortController();
    const started = startCodex(home, abort.signal);
    const failure = expect(started).rejects.toThrow("codex ended during initialize");
    const idFile = join(home, "process-id");
    await vi.waitFor(() => {
      expect(existsSync(idFile) && readFileSync(idFile, "utf8")).toMatch(/^\d+$/);
    });
    abort.abort();
    await failure;
    expect(isRunning(Number(readFileSync(idFile, "utf8")))).toBe(false);
    expect(lines()).toEqual([]);
  });

  it("rejects when the process cannot be created", async () => {
    const lines = spyOnLogs();
    vi.spyOn(process, "execPath", "get").mockReturnValue(join(temporaryHome(), "missing"));
    const startCodex = createStartCodex({
      environment: {},
      machineFolder: NO_MACHINE_FOLDER,
      program: "codex.mjs",
    });
    await expect(startCodex(temporaryHome())).rejects.toThrow("codex was not started: ENOENT");
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("ENOENT");
  });

  it.each(["EMFILE", "ENFILE"])("rejects when no file can be opened any more: %s", async (code) => {
    const lines = spyOnLogs();
    const startCodex = createStartCodex({
      environment: {},
      machineFolder: NO_MACHINE_FOLDER,
      program: "codex.mjs",
    });
    const home = temporaryHome();
    vi.mocked(spawn).mockImplementationOnce(() => {
      // As Node does: neither streams nor a process, then an event.
      const child = new EventEmitter();
      process.nextTick(() => {
        child.emit("error", Object.assign(new Error(`spawn node ${code}`), { code }));
      });
      return child as ChildProcess;
    });
    await expect(startCodex(home)).rejects.toThrow(`codex was not started: ${code}`);
    expect(lines()).toHaveLength(1);
  });

  it("does not start Codex while the machine has settings for it", async () => {
    const machineFolder = temporaryHome();
    writeFileSync(join(machineFolder, "managed_config.toml"), "");
    const startCodex = createStartCodex({
      environment: process.env,
      machineFolder,
      program: writeCodexProgram(),
    });
    vi.mocked(spawn).mockClear();
    await expect(startCodex(temporaryHome())).rejects.toBeInstanceOf(CodexMachineSettingsError);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("looks for these settings in /etc/codex when no folder is given", async () => {
    vi.mocked(readdirSync).mockImplementationOnce(() => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    });
    // The program would not even initialize, were it started.
    const program = writeCodexProgram({ initialize: "ends" });
    const startCodex = createStartCodex({ environment: process.env, program });
    await expect(startCodex(temporaryHome())).rejects.toThrow("/etc/codex");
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

  it("logs why the group was not killed, unless nobody was left in it", async () => {
    const lines = spyOnLogs();
    const { codex, inspected } = await startCodexProgram();
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    });
    await codex.client.request("end", {});
    await vi.waitFor(() => {
      expect(kill).toHaveBeenCalledWith(-inspected.processId, "SIGKILL");
    });
    kill.mockRestore();
    expect(lines()).toHaveLength(2);
    expect(lines()[1]).toContain('"code":"EPERM"');
  });

  it("logs nothing when nobody is left in the group", async () => {
    const lines = spyOnLogs();
    const { codex } = await startCodexProgram({ childLeavesGroup: true });
    await codex.client.request("end", {});
    await codex.ended;
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("ended by itself");
  });

  it("kills a Codex whose line has no end, and does not say that it ended by itself", async () => {
    const lines = spyOnLogs();
    const { codex, inspected } = await startCodexProgram();
    await expect(codex.client.request("flood", {})).rejects.toThrow("codex ended during flood");
    await codex.ended;
    expect(isRunning(inspected.processId)).toBe(false);
    expect(lines()[0]).toContain("too long");
    expect(lines().join()).not.toContain("by itself");
  });

  it("runs the launcher of the package that it depends on, with this Node", async () => {
    spyOnLogs();
    const home = temporaryHome();
    // In place of Node: it writes the program that it is given, and never starts it.
    const node = join(temporaryHome(), "node");
    writeFileSync(node, '#!/bin/sh\nprintf %s "$1" > "$HOME/program"\n', { mode: 0o755 });
    vi.spyOn(process, "execPath", "get").mockReturnValue(node);
    const startCodex = createStartCodex({
      environment: process.env,
      machineFolder: NO_MACHINE_FOLDER,
    });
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
