import { chmodSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CodexLoginTracker } from "../../../src/drivers/codex-login-tracker.ts";
import { temporaryHome, writeCodexLogin } from "../../helpers.ts";

describe("CodexLoginTracker.tryWrite", () => {
  it("gives nothing when the folder can be written, and leaves nothing in it", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    expect(new CodexLoginTracker(home).tryWrite()).toBeUndefined();
    expect(readdirSync(join(home, ".codex"))).toEqual(["auth.json"]);
  });

  it("gives the code of the system when it cannot", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    chmodSync(join(home, ".codex"), 0o500);
    expect(new CodexLoginTracker(home).tryWrite()).toBe("EACCES");
  });
});
