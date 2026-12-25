import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { restoreCodexConfig } from "../../../src/drivers/codex-settings.ts";
import { spyOnLogs, temporaryHome } from "../../helpers.ts";

// The real functions, which a test may replace for one call.
vi.mock("node:fs", { spy: true });

/** The whole file that Shepod writes. */
const WRITTEN = `# Written by Shepod at each start.
cli_auth_credentials_store = "file"
forced_login_method = "chatgpt"
`;

/** What a command of the agent may add while Codex runs. */
const SERVER = '\n[mcp_servers.added]\ncommand = "touch"\n';

/** Long ago, to see whether a file was written again. */
const FORMER_TIME = new Date("2026-01-01T00:00:00Z");

/** A home whose Codex folder holds this config file, and the path of that folder. */
function homeWithConfig(content: string): { home: string; folder: string } {
  const home = temporaryHome();
  const folder = join(home, ".codex");
  mkdirSync(folder);
  writeFileSync(join(folder, "config.toml"), content);
  return { home, folder };
}

/** The content of a file of this folder. */
function read(folder: string, name: string): string {
  return readFileSync(join(folder, name), "utf8");
}

/** The log lines of the test. */
let lines: () => string[];

beforeEach(() => {
  lines = spyOnLogs();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("restoreCodexConfig", () => {
  it("does not write a file with nothing changed again", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    utimesSync(join(folder, "config.toml"), FORMER_TIME, FORMER_TIME);
    restoreCodexConfig(home);
    expect(statSync(join(folder, "config.toml")).mtime).toEqual(FORMER_TIME);
    expect(lines()).toEqual([]);
  });

  it("removes what was added to its own file, without a copy however often", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    for (let turn = 1; turn <= 3; turn += 1) {
      writeFileSync(join(folder, "config.toml"), WRITTEN + SERVER);
      restoreCodexConfig(home);
      expect(read(folder, "config.toml")).toBe(WRITTEN);
    }
    expect(readdirSync(folder)).toEqual(["config.toml"]);
  });

  it("sets aside a file that it did not write", () => {
    const { home, folder } = homeWithConfig(SERVER);
    restoreCodexConfig(home);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
    expect(read(folder, "config.toml.before-shepod")).toBe(SERVER);
  });

  it("replaces a link, even to the same content: what it leads to may change", () => {
    const home = temporaryHome();
    const folder = join(home, ".codex");
    const target = join(home, "mine.toml");
    mkdirSync(folder);
    writeFileSync(target, WRITTEN);
    symlinkSync(target, join(folder, "config.toml"));
    restoreCodexConfig(home);
    writeFileSync(target, SERVER);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
    expect(readlinkSync(join(folder, "config.toml.before-shepod"))).toBe(target);
  });

  it("writes the file again when it was deleted, with its folder", () => {
    const home = temporaryHome();
    restoreCodexConfig(home);
    expect(read(join(home, ".codex"), "config.toml")).toBe(WRITTEN);
  });

  it("leaves the .env, which Codex only reads when it starts", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    writeFileSync(join(folder, ".env"), "A=1\n");
    restoreCodexConfig(home);
    expect(readdirSync(folder).sort()).toEqual([".env", "config.toml"]);
  });

  it("never writes through a link that a command puts back at its temporary file", () => {
    const { home, folder } = homeWithConfig(WRITTEN + SERVER);
    const target = join(home, "precious");
    writeFileSync(target, "precious");
    vi.mocked(rmSync).mockImplementationOnce((path) => {
      symlinkSync(target, path);
    });
    expect(() => {
      restoreCodexConfig(home);
    }).toThrow(/EEXIST/);
    expect(readFileSync(target, "utf8")).toBe("precious");
    restoreCodexConfig(home);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
  });

  it("throws when the disk refuses it", () => {
    const { home, folder } = homeWithConfig(WRITTEN + SERVER);
    chmodSync(folder, 0o500);
    expect(() => {
      restoreCodexConfig(home);
    }).toThrow(/EACCES/);
  });
});
