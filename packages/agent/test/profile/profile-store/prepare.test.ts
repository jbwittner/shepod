import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, temporaryHome } from "../../helpers.ts";

describe("ProfileStore.prepare", () => {
  it("gives the folder of the last configuration", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home);
    store.install({ ...configurationMessage({}), soul: "Be kind." });

    expect(store.prepare()).toBe(join(home, ".shepod/profile"));
  });

  it("puts back the files that an earlier turn changed or removed", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home);
    store.install(configurationMessage({ a: "a", b: "b" }));
    writeFileSync(join(home, ".shepod/profile/skills/a/SKILL.md"), "changed");
    rmSync(join(home, ".shepod/profile/skills/b"), { recursive: true });

    store.prepare();

    expect(readFileSync(join(home, ".shepod/profile/skills/a/SKILL.md"), "utf8")).toBe("a");
    expect(readFileSync(join(home, ".shepod/profile/skills/b/SKILL.md"), "utf8")).toBe("b");
  });

  it("throws before the first configuration", () => {
    expect(() => new ProfileStore(temporaryHome()).prepare()).toThrow("no configuration");
  });
});
