import { describe, expect, it } from "vitest";

import { ConfigurationCheckSchema } from "../../../src/index.ts";

describe("ConfigurationCheckSchema", () => {
  it.each(["new_version", "unchanged", "failed"])("accepts the outcome %s", (outcome) => {
    const check = { outcome, configuration: { agents: [], skills: [] } };

    expect(ConfigurationCheckSchema.parse(check)).toEqual(check);
  });

  it("refuses another outcome", () => {
    const check = { outcome: "running", configuration: { agents: [] } };

    expect(ConfigurationCheckSchema.safeParse(check).success).toBe(false);
  });
});
