import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { writeCodexConfig } from "../../../src/drivers/codex-settings.ts";
import { temporaryHome } from "../../helpers.ts";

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
});
