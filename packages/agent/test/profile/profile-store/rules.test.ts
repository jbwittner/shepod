import { describe, expect, it } from "vitest";

import { ProfileStore } from "../../../src/profile/profile-store.ts";
import { configurationMessage, SETTINGS, temporaryHome } from "../../helpers.ts";

describe("ProfileStore.rules", () => {
  it("gives the settings and SOUL.md of the last configuration, undefined before the first", () => {
    const store = new ProfileStore(temporaryHome());
    expect(store.rules).toBeUndefined();

    store.install({ ...configurationMessage({ a: "a" }), soul: "Be kind." });
    expect(store.rules).toEqual({ settings: SETTINGS, soul: "Be kind." });
  });
});
