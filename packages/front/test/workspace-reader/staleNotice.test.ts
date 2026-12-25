import { describe, expect, it } from "vitest";

import { staleNotice, UNREAD_LISTS } from "../../src/lib/workspace-reader.ts";

/** A local date, as the page shows it in the time zone of the browser. */
const READ_AT = new Date(2026, 11, 25, 14, 5).getTime();

describe("staleNotice", () => {
  it("says nothing before the first read, nor while the lists are fresh", () => {
    expect(staleNotice(UNREAD_LISTS)).toBeUndefined();
    expect(staleNotice({ ...UNREAD_LISTS, readAt: READ_AT })).toBeUndefined();
  });

  it("says when old lists were read, with the day for a page left open overnight", () => {
    expect(staleNotice({ ...UNREAD_LISTS, isStale: true, readAt: READ_AT })).toBe(
      "These lists are out of date: last read on Dec 25, 14:05.",
    );
  });

  it("says that a list could not be read when they never both were", () => {
    expect(staleNotice({ ...UNREAD_LISTS, isStale: true })).toBe(
      "The agents or the conversations could not be read.",
    );
  });
});
