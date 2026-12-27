import { describe, expect, it } from "vitest";

import { readQuotas } from "../../src/lib/quotas.ts";
import { answering, quotaOf, unreachable } from "../helpers.ts";

describe("readQuotas", () => {
  it("gives the quotas of each account", async () => {
    const quotas = [quotaOf()];
    const core = answering(200, { quotas });
    expect(await readQuotas(core.fetcher)).toEqual(quotas);
    expect(core.sent).toEqual([{ path: "/api/quotas", method: "GET", body: undefined }]);
  });

  it("is undefined when the core refuses, does not answer or breaks the contract", async () => {
    expect(await readQuotas(answering(503).fetcher)).toBeUndefined();
    expect(await readQuotas(unreachable())).toBeUndefined();
    expect(await readQuotas(answering(200, { quotas: "none" }).fetcher)).toBeUndefined();
  });
});
