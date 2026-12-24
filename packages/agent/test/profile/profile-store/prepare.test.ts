import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, subagentOf, temporaryHome } from "../../helpers.ts";

describe("ProfileStore.prepare", () => {
  it("gives the folder of the last configuration", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles);
    store.install({ ...configurationMessage({}), soul: "Be kind." });

    expect(store.prepare()).toBe(join(home, ".shepod/profile"));
  });

  it("puts back the files that an earlier turn changed or removed", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles);
    store.install(configurationMessage({ a: "a", b: "b" }));
    writeFileSync(join(home, ".shepod/profile/skills/a/SKILL.md"), "changed");
    rmSync(join(home, ".shepod/profile/skills/b"), { recursive: true });

    store.prepare();

    expect(readFileSync(join(home, ".shepod/profile/skills/a/SKILL.md"), "utf8")).toBe("a");
    expect(readFileSync(join(home, ".shepod/profile/skills/b/SKILL.md"), "utf8")).toBe("b");
  });

  it("puts back a sub-agent that an earlier turn changed, with its limits", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home, subagentFiles);
    const path = join(home, ".shepod/profile/agents/reviewer.md");
    store.install({ ...configurationMessage({}), subagents: [subagentOf({ tools: "Read" })] });
    writeFileSync(path, "---\nname: reviewer\ndescription: Reviews\n---\n");

    store.prepare();

    expect(readFileSync(path, "utf8")).toBe(
      "---\nname: reviewer\ndescription: Reviews\ntools: Read\n---\nYou review.\n",
    );
  });

  it("throws before the first configuration", () => {
    expect(() => new ProfileStore(temporaryHome(), subagentFiles).prepare()).toThrow(
      "no configuration",
    );
  });
});
