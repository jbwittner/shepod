import { describe, expect, it } from "vitest";

import { DELETION_PATH, deletionOf, LOSS_PATH, NO_LOSS, SlowCore } from "../helpers.ts";

describe("ConversationDeletion.delete", () => {
  it("deletes once, and says when it is done", async () => {
    const core = new SlowCore();
    const { deletion, page } = deletionOf(core.fetcher);
    void deletion.check();
    await core.answer(LOSS_PATH, NO_LOSS);
    const deleted = deletion.delete();
    expect(page.view.isDeleting).toBe(true);
    // A double click.
    expect(await deletion.delete()).toBe(false);
    await core.answer(DELETION_PATH, undefined, "oldest", 204);
    expect(await deleted).toBe(true);
    await expect(core.answer(DELETION_PATH, undefined)).rejects.toThrow("nothing waits");
  });

  it("does nothing before the end of the check: the user has read nothing yet", async () => {
    const core = new SlowCore();
    const { deletion } = deletionOf(core.fetcher);
    expect(await deletion.delete()).toBe(false);
    void deletion.check();
    expect(await deletion.delete()).toBe(false);
    await expect(core.answer(DELETION_PATH, undefined)).rejects.toThrow("nothing waits");
  });

  it("says why it is refused, keeps what would be lost, and can be asked again", async () => {
    const core = new SlowCore();
    const { deletion, page } = deletionOf(core.fetcher);
    void deletion.check();
    await core.answer(LOSS_PATH, NO_LOSS);
    const refused = deletion.delete();
    await core.answer(DELETION_PATH, {}, "oldest", 500);
    expect(await refused).toBe(false);
    expect(page.view).toMatchObject({ isDeleting: false, loss: NO_LOSS });
    expect(page.view.refusal).toContain("could not delete");
    const deleted = deletion.delete();
    expect(page.view.refusal).toBeUndefined();
    await core.answer(DELETION_PATH, undefined, "oldest", 204);
    expect(await deleted).toBe(true);
  });
});
