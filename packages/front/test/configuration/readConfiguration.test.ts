import { describe, expect, it } from "vitest";

import { readConfiguration } from "../../src/lib/configuration.ts";
import { answering, configurationOf, unreachable } from "../helpers.ts";

describe("readConfiguration", () => {
  it("gives what the core read", async () => {
    const core = answering(200, configurationOf());
    expect(await readConfiguration(core.fetcher)).toEqual(configurationOf());
    expect(core.sent).toEqual([{ path: "/api/configuration", method: "GET", body: undefined }]);
  });

  it("gives nothing when the core does not answer or breaks the contract", async () => {
    expect(await readConfiguration(unreachable())).toBeUndefined();
    expect(await readConfiguration(answering(401).fetcher)).toBeUndefined();
    expect(await readConfiguration(answering(200, {}).fetcher)).toBeUndefined();
  });
});
