import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { readInstructions } from "../../../src/drivers/instructions.ts";
import { temporaryHome } from "../../helpers.ts";

describe("readInstructions", () => {
  it("gives the file of the folder, up to 40,000 characters", () => {
    const folder = temporaryHome();
    writeFileSync(join(folder, "CLAUDE.md"), "Use tabs.");
    writeFileSync(join(folder, "AGENTS.md"), "a".repeat(40_001));
    expect(readInstructions(folder, "CLAUDE.md")).toBe("Use tabs.");
    expect(readInstructions(folder, "AGENTS.md")).toBe("a".repeat(40_000));
  });

  it("follows a link that stays in the folder", () => {
    const folder = temporaryHome();
    writeFileSync(join(folder, "AGENTS.md"), "Use tabs.");
    symlinkSync("AGENTS.md", join(folder, "CLAUDE.md"));
    expect(readInstructions(folder, "CLAUDE.md")).toBe("Use tabs.");
  });

  it("is empty for a link out of the folder, even to one whose name starts the same", () => {
    const home = temporaryHome();
    const folder = join(home, "conversation");
    mkdirSync(folder);
    mkdirSync(`${folder}-other`);
    writeFileSync(join(`${folder}-other`, "secret"), "secret");
    symlinkSync(join(`${folder}-other`, "secret"), join(folder, "CLAUDE.md"));
    expect(readInstructions(folder, "CLAUDE.md")).toBe("");
  });

  it("is empty without a file, or with a folder in its place", () => {
    const folder = temporaryHome();
    expect(readInstructions(folder, "CLAUDE.md")).toBe("");
    mkdirSync(join(folder, "CLAUDE.md"));
    expect(readInstructions(folder, "CLAUDE.md")).toBe("");
  });
});
