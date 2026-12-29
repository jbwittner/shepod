import { describe, expect, it } from "vitest";

import { TransferLimit } from "../../../src/attachments/transfer-limit.ts";

/** A piece of work that the test ends, and whether it has started. */
type Work = { gate: PromiseWithResolvers<string>; isStarted: boolean };

/** Runs this many pieces of work under this limit. */
function runAll(
  limit: TransferLimit,
  count: number,
): { works: Work[]; results: Promise<string>[] } {
  const works: Work[] = [];
  const results: Promise<string>[] = [];
  for (let index = 0; index < count; index += 1) {
    const work: Work = { gate: Promise.withResolvers<string>(), isStarted: false };
    works.push(work);
    results.push(
      limit.run(() => {
        work.isStarted = true;
        return work.gate.promise;
      }),
    );
  }
  return { works, results };
}

/** Lets the promises already settled go on. */
async function settleAll(): Promise<void> {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe("TransferLimit.run", () => {
  it("has the work past the limit wait, then starts it in the order it came", async () => {
    const { works, results } = runAll(new TransferLimit(2), 4);
    await settleAll();
    expect(works.map((work) => work.isStarted)).toEqual([true, true, false, false]);
    works[1]?.gate.resolve("second");
    expect(await results[1]).toBe("second");
    await settleAll();
    expect(works.map((work) => work.isStarted)).toEqual([true, true, true, false]);
  });

  it("makes room after a failure, which it gives back", async () => {
    const { works, results } = runAll(new TransferLimit(1), 2);
    works[0]?.gate.reject(new Error("cut"));
    await expect(results[0]).rejects.toThrow("cut");
    await settleAll();
    expect(works[1]?.isStarted).toBe(true);
  });
});
