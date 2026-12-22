import { describe, expect, it } from "vitest";

import { ConfigurationPath } from "../../../src/index.ts";

describe("ConfigurationPath.skill", () => {
  it("gives the folder in the query, encoded", () => {
    expect(ConfigurationPath.skill("skills/a b&c")).toBe(
      "/api/configuration/skill?folder=skills%2Fa%20b%26c",
    );
  });
});
