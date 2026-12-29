import { describe, expect, it } from "vitest";

import { withAttachmentList } from "../../../src/turns/attachment-text.ts";
import { receivedFile, receivedImage } from "../../helpers.ts";

describe("withAttachmentList", () => {
  it("leaves a text without files as it is", () => {
    expect(withAttachmentList("Hello", [])).toBe("Hello");
  });

  it("names each file after the text, and says which images are shown", () => {
    const image = receivedImage({ path: "/files/a/pasted-1.png", size: 412 * 1024 });
    const file = receivedFile({ path: "/files/b/server.log", size: 84 * 1024 });
    const large = receivedImage({ path: "/files/c/large.png", size: 1024, width: 5000 });
    expect(withAttachmentList("Look", [image, file, large])).toBe(
      [
        "Look",
        "",
        "Files attached by the user:",
        "- /files/a/pasted-1.png (image/png, 412 kB, shown above)",
        "- /files/b/server.log (84 kB)",
        "- /files/c/large.png (image/png, 1 kB, not shown: open the file to see it)",
      ].join("\n"),
    );
  });

  it("says that no image is shown to a model that takes text only", () => {
    const image = receivedImage({ path: "/files/a/one.png", size: 1024 });
    expect(withAttachmentList("Look", [image], false)).toBe(
      "Look\n\nFiles attached by the user:\n- /files/a/one.png (image/png, 1 kB, not shown: this model takes text only)",
    );
  });
});
