import { describe, expect, it } from "vitest";

import { readAttachmentName } from "../../../src/attachments/attachment-name.ts";

describe("readAttachmentName", () => {
  it("decodes the name as the user's system gave it", () => {
    const name = "été 1/2 (final)*'\"; 📷.png";
    expect(readAttachmentName(encodeURIComponent(name))).toBe(name);
  });

  it("removes what could hide the end of the name, or write a line of its own", () => {
    expect(readAttachmentName("a%00b%0D%0Ac%7F%C2%85.txt")).toBe("abc.txt");
    expect(readAttachmentName(encodeURIComponent("invoice\u202Efdp.exe\u2028"))).toBe(
      "invoicefdp.exe",
    );
  });

  it("cuts a long name before its extension, never inside an emoji", () => {
    const cut = readAttachmentName(encodeURIComponent(`${"a".repeat(300)}.log`));
    expect(cut).toBe(`${"a".repeat(251)}.log`);
    const emojis = readAttachmentName(encodeURIComponent(`${"📷".repeat(200)}.log`));
    expect(emojis).toBe(`${"📷".repeat(125)}.log`);
    expect(readAttachmentName("a".repeat(300))).toBe("a".repeat(255));
    expect(readAttachmentName(`a.${"b".repeat(300)}`)).toBe(`a.${"b".repeat(253)}`);
  });

  it("names a file whose name has nothing to show", () => {
    expect(readAttachmentName("%0A")).toBe("file");
    expect(readAttachmentName("%20%20")).toBe("file");
  });

  it.each([undefined, "", "%", "%E9t%E9.txt", ["a", "b"]])(
    "gives nothing for the header %j, which no page sends",
    (header) => {
      expect(readAttachmentName(header)).toBeUndefined();
    },
  );
});
