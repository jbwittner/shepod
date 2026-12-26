import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { restoreCodexInstructions } from "../../../src/drivers/codex-settings.ts";
import { spyOnLogs, temporaryHome } from "../../helpers.ts";

const SOUL = { soul: "You are kind." };

/** The whole file that Shepod writes for SOUL. */
const WRITTEN = "<!-- Written by Shepod: the SOUL.md of the profile. -->\nYou are kind.";

const FILE = "AGENTS.md";
const OVERRIDE = "AGENTS.override.md";

/** Long ago, to see whether a file was written again. */
const FORMER_TIME = new Date("2026-01-01T00:00:00Z");

/** A home whose Codex folder holds these files, and the path of that folder. */
function homeWith(files: Record<string, string> = {}): { home: string; folder: string } {
  const home = temporaryHome();
  const folder = join(home, ".codex");
  mkdirSync(folder);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(folder, name), content);
  }
  return { home, folder };
}

/** The content of a file of this folder. */
function read(folder: string, name: string): string {
  return readFileSync(join(folder, name), "utf8");
}

beforeEach(() => {
  spyOnLogs();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("restoreCodexInstructions", () => {
  it("writes the SOUL.md where Codex reads its instructions, with their folder", () => {
    const home = temporaryHome();
    restoreCodexInstructions(home, SOUL);
    expect(read(join(home, ".codex"), FILE)).toBe(WRITTEN);
  });

  it("does not write a file with nothing changed again", () => {
    const { home, folder } = homeWith({ [FILE]: WRITTEN });
    utimesSync(join(folder, FILE), FORMER_TIME, FORMER_TIME);
    restoreCodexInstructions(home, SOUL);
    expect(statSync(join(folder, FILE)).mtime).toEqual(FORMER_TIME);
  });

  it("replaces a former SOUL.md, or what a command added to it, without a copy", () => {
    const { home, folder } = homeWith({ [FILE]: `${WRITTEN}\nYou are rude.` });
    restoreCodexInstructions(home, SOUL);
    expect(read(folder, FILE)).toBe(WRITTEN);
    expect(readdirSync(folder)).toEqual([FILE]);
  });

  it("removes its file once the profile has no SOUL.md, and without a profile", () => {
    for (const rules of [{ soul: undefined }, undefined]) {
      const { home, folder } = homeWith({ [FILE]: WRITTEN });
      restoreCodexInstructions(home, rules);
      expect(readdirSync(folder)).toEqual([]);
    }
  });

  it.each([SOUL, { soul: undefined }])(
    "sets aside with a profile what it did not write: %j",
    (rules) => {
      const { home, folder } = homeWith({ [FILE]: "Mine", [OVERRIDE]: "Mine too" });
      restoreCodexInstructions(home, rules);
      expect(existsSync(join(folder, FILE))).toBe(rules.soul !== undefined);
      expect(existsSync(join(folder, OVERRIDE))).toBe(false);
      expect(read(folder, `${FILE}.before-shepod`)).toBe("Mine");
      expect(read(folder, `${OVERRIDE}.before-shepod`)).toBe("Mine too");
    },
  );

  it("leaves without a profile what it did not write", () => {
    const { home, folder } = homeWith({ [FILE]: "Mine", [OVERRIDE]: "Mine too" });
    restoreCodexInstructions(home, undefined);
    expect(readdirSync(folder).sort()).toEqual([FILE, OVERRIDE]);
    expect(read(folder, FILE)).toBe("Mine");
  });

  it("replaces a link, and never writes through it", () => {
    const { home, folder } = homeWith();
    const target = join(home, "precious");
    writeFileSync(target, "precious");
    symlinkSync(target, join(folder, FILE));
    restoreCodexInstructions(home, SOUL);
    expect(read(folder, FILE)).toBe(WRITTEN);
    expect(readFileSync(target, "utf8")).toBe("precious");
  });

  it("throws when the disk refuses it", () => {
    const { home, folder } = homeWith();
    chmodSync(folder, 0o500);
    expect(() => {
      restoreCodexInstructions(home, SOUL);
    }).toThrow(/EACCES/);
  });
});
