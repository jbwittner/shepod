import { describe, expect, it } from "vitest";

import { deletionOf, LOSS_PATH, NO_LOSS, OFFLINE_REFUSAL, SlowCore } from "../helpers.ts";

describe("ConversationDeletion.check", () => {
  it("gives what would be lost once the core answered", async () => {
    const core = new SlowCore();
    const { deletion, page } = deletionOf(core.fetcher);
    void deletion.check();
    expect(page.view).toMatchObject({ isChecking: true, loss: undefined });
    await core.answer(LOSS_PATH, NO_LOSS);
    expect(page.view).toMatchObject({ isChecking: false, loss: NO_LOSS, problem: undefined });
  });

  it("says why nothing can be said, which lets the user delete all the same", async () => {
    const core = new SlowCore();
    const { deletion, page } = deletionOf(core.fetcher);
    void deletion.check();
    await core.answer(LOSS_PATH, OFFLINE_REFUSAL, "oldest", 409);
    expect(page.view).toMatchObject({
      isChecking: false,
      loss: undefined,
      problem: OFFLINE_REFUSAL.message,
    });
  });

  it("forgets the former check when the dialog opens again, even if its answer is late", async () => {
    const core = new SlowCore();
    const { deletion, page } = deletionOf(core.fetcher);
    void deletion.check();
    void deletion.check();
    await core.answer(LOSS_PATH, { ...NO_LOSS, looseFiles: 1 }, "oldest");
    expect(page.view).toMatchObject({ isChecking: true, loss: undefined });
    await core.answer(LOSS_PATH, NO_LOSS);
    expect(page.view).toMatchObject({ isChecking: false, loss: NO_LOSS });
  });
});
