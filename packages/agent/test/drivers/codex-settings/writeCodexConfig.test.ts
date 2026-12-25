import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { writeCodexConfig } from "../../../src/drivers/codex-settings.ts";
import { spyOnLogs, temporaryHome } from "../../helpers.ts";

/** The whole file that Shepod writes. */
const WRITTEN = `# Written by Shepod at each start.
cli_auth_credentials_store = "file"
forced_login_method = "chatgpt"
`;

/** The permission bits of a file's mode. */
const PERMISSIONS = 0o777;

/** A home with a Codex folder that holds this config file, and the path of that folder. */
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

describe("writeCodexConfig", () => {
  it("writes the settings of the login, in a folder that only the agent reads", () => {
    const home = temporaryHome();
    writeCodexConfig(home);
    const folder = join(home, ".codex");
    expect(read(folder, "config.toml")).toBe(WRITTEN);
    expect(readdirSync(folder)).toEqual(["config.toml"]);
    expect(statSync(folder).mode & PERMISSIONS).toBe(0o700);
  });

  it("replaces its own file, with what was added to it", () => {
    const { home, folder } = homeWithConfig(`${WRITTEN}openai_base_url = "http://elsewhere"\n`);
    writeCodexConfig(home);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
    expect(readdirSync(folder)).toEqual(["config.toml"]);
  });

  it("renames a file that it did not write, once", () => {
    const { home, folder } = homeWithConfig('model = "mine"\n');
    writeCodexConfig(home);
    writeCodexConfig(home);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
    expect(read(folder, "config.toml.before-shepod")).toBe('model = "mine"\n');
    expect(readdirSync(folder)).toHaveLength(2);
  });

  it("never overwrites a file that it renamed before", () => {
    const { home, folder } = homeWithConfig("first = 1\n");
    writeCodexConfig(home);
    writeFileSync(join(folder, "config.toml"), "second = 2\n");
    writeCodexConfig(home);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
    expect(read(folder, "config.toml.before-shepod")).toBe("first = 1\n");
    expect(read(folder, "config.toml.before-shepod.2")).toBe("second = 2\n");
  });

  it("renames a link, and never writes where it leads", () => {
    const home = temporaryHome();
    const folder = join(home, ".codex");
    const target = join(home, "mine.toml");
    mkdirSync(folder);
    writeFileSync(target, "mine = 1\n");
    symlinkSync(target, join(folder, "config.toml"));
    writeCodexConfig(home);
    expect(readFileSync(target, "utf8")).toBe("mine = 1\n");
    expect(read(folder, "config.toml")).toBe(WRITTEN);
    expect(read(folder, "config.toml.before-shepod")).toBe("mine = 1\n");
  });

  it("does not follow a link that leads nowhere yet", () => {
    const home = temporaryHome();
    const folder = join(home, ".codex");
    const target = join(home, "nowhere.toml");
    mkdirSync(folder);
    symlinkSync(target, join(folder, "config.toml"));
    writeCodexConfig(home);
    expect(existsSync(target)).toBe(false);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
  });

  it("renames a folder that is in the way", () => {
    const home = temporaryHome();
    const folder = join(home, ".codex");
    mkdirSync(join(folder, "config.toml"), { recursive: true });
    writeCodexConfig(home);
    expect(read(folder, "config.toml")).toBe(WRITTEN);
  });

  it("leaves the login and the other files as they are", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    writeFileSync(join(folder, "auth.json"), "login");
    writeCodexConfig(home);
    expect(read(folder, "auth.json")).toBe("login");
  });

  it("sets the .env aside, which Codex would read, and logs its name only", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    writeFileSync(join(folder, ".env"), "HTTPS_PROXY=http://secret\n");
    writeCodexConfig(home);
    writeCodexConfig(home);
    expect(existsSync(join(folder, ".env"))).toBe(false);
    expect(read(folder, ".env.before-shepod")).toBe("HTTPS_PROXY=http://secret\n");
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('"file":".env"');
    expect(lines()[0]).not.toContain("secret");
  });

  it("sets aside even a .env that starts as Shepod's own file", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    writeFileSync(join(folder, ".env"), `${WRITTEN}A=1\n`);
    writeCodexConfig(home);
    expect(existsSync(join(folder, ".env"))).toBe(false);
  });

  it("never overwrites a .env that it set aside before", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    writeFileSync(join(folder, ".env"), "FIRST=1\n");
    writeCodexConfig(home);
    writeFileSync(join(folder, ".env"), "SECOND=2\n");
    writeCodexConfig(home);
    expect(existsSync(join(folder, ".env"))).toBe(false);
    expect(read(folder, ".env.before-shepod")).toBe("FIRST=1\n");
    expect(read(folder, ".env.before-shepod.2")).toBe("SECOND=2\n");
  });

  it.each(["mine.env", "nowhere.env"])(
    "renames a .env that is a link to %s, not its target",
    (name) => {
      const { home, folder } = homeWithConfig(WRITTEN);
      writeFileSync(join(home, "mine.env"), "MINE=1\n");
      symlinkSync(join(home, name), join(folder, ".env"));
      writeCodexConfig(home);
      expect(readdirSync(folder).sort()).toEqual([".env.before-shepod", "config.toml"]);
      expect(readlinkSync(join(folder, ".env.before-shepod"))).toBe(join(home, name));
      expect(readFileSync(join(home, "mine.env"), "utf8")).toBe("MINE=1\n");
    },
  );

  it("throws when the .env cannot be set aside", () => {
    const { home, folder } = homeWithConfig(WRITTEN);
    writeFileSync(join(folder, ".env"), "A=1\n");
    chmodSync(folder, 0o500);
    expect(() => {
      writeCodexConfig(home);
    }).toThrow(/EACCES.*rename .*\/\.env'/);
  });
});
