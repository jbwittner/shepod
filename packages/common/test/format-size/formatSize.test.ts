import { describe, expect, it } from "vitest";

import { formatSize } from "../../src/index.ts";

describe("formatSize", () => {
  it("writes a small size in bytes", () => {
    expect(formatSize(0)).toBe("0 bytes");
    expect(formatSize(1)).toBe("1 byte");
    expect(formatSize(1023)).toBe("1023 bytes");
  });

  it("writes whole kilobytes, then megabytes with one decimal when it is not zero", () => {
    expect(formatSize(1024)).toBe("1 kB");
    expect(formatSize(84 * 1024 + 200)).toBe("84 kB");
    expect(formatSize(1024 * 1024)).toBe("1 MB");
    expect(formatSize(1.25 * 1024 * 1024)).toBe("1.3 MB");
    expect(formatSize(10 * 1024 * 1024)).toBe("10 MB");
  });

  it("never writes 1024 kB", () => {
    expect(formatSize(1024 * 1024 - 1)).toBe("1 MB");
  });
});
