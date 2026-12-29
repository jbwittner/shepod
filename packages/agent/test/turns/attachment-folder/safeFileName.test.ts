import { describe, expect, it } from "vitest";

import { safeFileName } from "../../../src/turns/attachment-folder.ts";

describe("safeFileName", () => {
  it.each([
    ["server.log", "server.log"],
    ["Screenshot 2026-12-29 (1).png", "Screenshot_2026-12-29__1_.png"],
    ["été.pdf", "_t_.pdf"],
    ["../../.ssh/id_rsa", "_._.._.ssh_id_rsa"],
    [".env", "_env"],
    ["..", "_."],
    ["a\n- /etc/passwd (shown above)", "a_-__etc_passwd__shown_above_"],
    ["", "_"],
  ])("turns %j into %j", (name, safe) => {
    expect(safeFileName(name)).toBe(safe);
  });
});
