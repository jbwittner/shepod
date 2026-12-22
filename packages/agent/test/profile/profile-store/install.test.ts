import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, temporaryHome } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ProfileStore.install", () => {
  it("writes the files on the agent's disk at once, where they stay", () => {
    const home = temporaryHome();
    new ProfileStore(home).install(configurationMessage({ java: "Java" }));

    expect(readFileSync(join(home, ".shepod/profile/skills/java/SKILL.md"), "utf8")).toBe("Java");
  });

  it("completes a file known by its digest, from the previous configuration or from the disk", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home);
    store.install(configurationMessage({ java: "Java", old: "Old" }));
    store.install(configurationMessage({ java: "Java" }, ["java"]));
    expect(existsSync(join(home, ".shepod/profile/skills/old"))).toBe(false);

    const restarted = new ProfileStore(home);
    restarted.install(configurationMessage({ java: "Java", copy: "Java" }, ["java", "copy"]));
    expect(readFileSync(join(home, ".shepod/profile/skills/copy/SKILL.md"), "utf8")).toBe("Java");
  });

  it("throws for a content it does not hold, and keeps the configuration it had", () => {
    const home = temporaryHome();
    const store = new ProfileStore(home);
    const first = configurationMessage({ java: "Java" });
    store.install(first);
    const wrong = configurationMessage({ java: "Java", other: "Other" }, ["java", "other"]);

    expect(() => {
      store.install(wrong);
    }).toThrow("the core did not send a content of the profile");
    expect(store.has(first.id)).toBe(true);
    expect(store.has(wrong.id)).toBe(false);
  });

  it("keeps a configuration that the disk refuses: the turn will say so", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const home = join(temporaryHome(), "file");
    writeFileSync(home, "not a folder");
    const store = new ProfileStore(home);
    const message = configurationMessage({ java: "Java" });

    store.install(message);

    expect(store.has(message.id)).toBe(true);
    expect(() => store.prepare()).toThrow();
  });
});
