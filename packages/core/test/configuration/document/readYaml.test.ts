import { describe, expect, it } from "vitest";

import { readYaml } from "../../../src/configuration/document.ts";

describe("readYaml", () => {
  it("reads the values of a file", () => {
    expect(readYaml("shepod.yaml", "version: 1\nagents: { demo: {} }\n")).toEqual({
      version: 1,
      agents: { demo: {} },
    });
  });

  it("names the line of an error, and quotes nothing of the file", () => {
    const text = "version: 1\nagents:\n  demo: [SECRET\n";

    expect(() => readYaml("shepod.yaml", text)).toThrow(
      /^`shepod\.yaml`: invalid YAML at line \d$/,
    );
  });

  it("refuses a setting given twice", () => {
    expect(() => readYaml("profile.yaml", "permissions: read-only\npermissions: all\n")).toThrow(
      "`profile.yaml`: invalid YAML at line 2",
    );
  });

  it("counts the lines from the start of the file", () => {
    expect(() => readYaml("a.md", "a: 1\na: 2\n", 2)).toThrow("`a.md`: invalid YAML at line 3");
  });

  it("refuses aliases that would grow without end", () => {
    const lines = ["a0: &a0 [x, x, x, x, x, x, x, x, x, x]"];
    for (let level = 1; level < 8; level += 1) {
      const aliases = Array(10)
        .fill(`*a${level - 1}`)
        .join(", ");
      lines.push(`a${level}: &a${level} [${aliases}]`);
    }

    expect(() => readYaml("shepod.yaml", lines.join("\n"))).toThrow("`shepod.yaml`: invalid YAML");
  });

  it("refuses a text so long that reading it would block the core", () => {
    const text = "a: 1\n".repeat(20_000);

    expect(() => readYaml("p.yaml", text)).toThrow("`p.yaml` holds more than 64 KiB of settings");
  });
});
