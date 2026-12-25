import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { contractFile, contractJsonSchema } from "../../../scripts/contract-schema.ts";
import { PROTOCOL_VERSION } from "../../../src/index.ts";

/** What to do when the contract is no longer the committed one. */
const CHANGED_CONTRACT_MESSAGE =
  "The core ↔ agent contract changed. Once a version is on main, raise PROTOCOL_VERSION, then run " +
  "`pnpm --filter @jbwittner/shepod-common contract` and `pnpm format`.";

describe("contractJsonSchema", () => {
  it("equals the committed contract of the current version", () => {
    const committed: unknown = JSON.parse(readFileSync(contractFile(PROTOCOL_VERSION), "utf8"));
    const current: unknown = JSON.parse(JSON.stringify(contractJsonSchema()));

    expect(current, CHANGED_CONTRACT_MESSAGE).toEqual(committed);
  });

  it("holds the hello and the messages of both sides", () => {
    expect(Object.keys(contractJsonSchema())).toEqual(["hello", "coreMessage", "agentMessage"]);
  });
});
