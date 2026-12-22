import { describe, expect, it } from "vitest";

import { packConfiguration } from "../../../src/database/configuration-content.ts";
import { sharingConfiguration } from "../../helpers.ts";

describe("packConfiguration", () => {
  it("keeps once the content that several agents share", () => {
    const packed = packConfiguration(sharingConfiguration());

    expect(packed.contents).toEqual(["c2hhcmVk", "b3du"]);
    expect(packed.files).toEqual([
      [{ path: "skills/a/SKILL.md", isExecutable: false, content: 0 }],
      [
        { path: "skills/a/SKILL.md", isExecutable: false, content: 0 },
        { path: "skills/b/run.sh", isExecutable: true, content: 1 },
      ],
      [],
    ]);
    expect(JSON.stringify(packed.configuration)).not.toContain("c2hhcmVk");
  });
});
