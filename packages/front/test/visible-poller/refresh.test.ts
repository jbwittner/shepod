import { describe, expect, it } from "vitest";

import { FakePolledPage } from "../helpers.ts";

describe("VisiblePoller.refresh", () => {
  it("reads again when somebody sees the page, and not otherwise", () => {
    const page = new FakePolledPage();
    page.poller.refresh();
    expect(page.readCount).toBe(1);
    page.visibilityState = "hidden";
    page.poller.refresh();
    expect(page.readCount).toBe(1);
  });
});
