import { describe, expect, it } from "vitest";

import { deletionsUnderTest } from "../../helpers.ts";

describe("AgentDeletions.countByAgent", () => {
  it("counts what each agent still has to delete", async () => {
    const { deletions, deleteOne } = deletionsUnderTest();
    await deleteOne();
    await deleteOne();
    await deleteOne("away");
    expect([...(await deletions.countByAgent())]).toEqual([
      ["demo", 2],
      ["away", 1],
    ]);
  });

  it("counts nothing while the store is unavailable: the agents are listed all the same", async () => {
    const { deletions, store, deleteOne } = deletionsUnderTest();
    await deleteOne();
    store.failure = "before";
    expect([...(await deletions.countByAgent())]).toEqual([]);
  });
});
