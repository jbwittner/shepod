import { chmodSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  CodexMachineSettingsError,
  refuseMachineSettings,
} from "../../../src/drivers/codex-settings.ts";
import { temporaryHome } from "../../helpers.ts";

// The real functions, which a test may replace for one call.
vi.mock("node:fs", { spy: true });

/** What refuseMachineSettings throws for this folder; undefined when it accepts it. */
function refusalOf(folder: string): unknown {
  let refusal: unknown;
  try {
    refuseMachineSettings(folder);
  } catch (error: unknown) {
    refusal = error;
  }
  return refusal;
}

describe("refuseMachineSettings", () => {
  it.each(["config.toml", "managed_config.toml", "requirements.toml"])(
    "refuses a folder that holds %s, and names the folder only",
    (name) => {
      const folder = temporaryHome();
      writeFileSync(join(folder, name), 'openai_base_url = "http://secret"\n');
      const refusal = refusalOf(folder);
      expect(refusal).toBeInstanceOf(CodexMachineSettingsError);
      expect(String(refusal)).toContain(folder);
      expect(String(refusal)).not.toContain(name);
      expect(String(refusal)).not.toContain("secret");
    },
  );

  it("refuses a link under one of these names, even one that leads nowhere yet", () => {
    const folder = temporaryHome();
    symlinkSync("/nonexistent/target", join(folder, "config.toml"));
    expect(refusalOf(folder)).toBeInstanceOf(CodexMachineSettingsError);
  });

  it("refuses a folder that it cannot read", () => {
    const folder = join(temporaryHome(), "codex");
    mkdirSync(folder);
    chmodSync(folder, 0o300);
    const refusal = refusalOf(folder);
    chmodSync(folder, 0o700);
    expect(refusal).toBeInstanceOf(CodexMachineSettingsError);
    expect(String(refusal)).toContain(folder);
  });

  it.each(["EMFILE", "ENFILE"])("does not accuse the folder of an agent's own lack: %s", (code) => {
    const failure = Object.assign(new Error(`${code}: too many open files`), { code });
    vi.mocked(readdirSync).mockImplementationOnce(() => {
      throw failure;
    });
    expect(refusalOf(temporaryHome())).toBe(failure);
  });

  it("accepts a folder that is missing, empty, or holds something else", () => {
    const folder = temporaryHome();
    expect(refusalOf(join(folder, "missing"))).toBeUndefined();
    expect(refusalOf(folder)).toBeUndefined();
    writeFileSync(join(folder, "notes.txt"), "");
    expect(refusalOf(folder)).toBeUndefined();
  });
});
