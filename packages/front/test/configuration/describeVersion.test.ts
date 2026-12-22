import { describe, expect, it } from "vitest";

import { describeVersion } from "../../src/lib/configuration.ts";
import { configurationOf } from "../helpers.ts";

describe("describeVersion", () => {
  it("names the repository, the branch and the start of the commit", () => {
    expect(describeVersion(configurationOf())).toBe(
      "github.com/me/my-shepod-config · main @ 3f2a91c",
    );
  });

  it("names no commit before the first version, and nothing without a repository", () => {
    const configuration = configurationOf();
    delete configuration.version;
    expect(describeVersion(configuration)).toBe("github.com/me/my-shepod-config · main");
    expect(describeVersion({ agents: [], skills: [] })).toBe("");
  });
});
