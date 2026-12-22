import { describe, expect, it } from "vitest";

import { readSkill } from "../../../src/configuration/skill.ts";

const FOLDER = "skills/java/conventions";

describe("readSkill", () => {
  it("reads the name and the description, and leaves the other fields to Claude Code", () => {
    const text = "---\nname: java\ndescription: How we write Java\nhooks: { a: 1 }\n---\nBody";

    expect(readSkill(FOLDER, text)).toEqual({
      name: "java",
      description: "How we write Java",
      folder: FOLDER,
    });
  });

  it("takes the name of the folder when there is none", () => {
    expect(readSkill(FOLDER, "---\ndescription: d\n---\n").name).toBe("conventions");
  });

  it("accepts a description that holds a colon, which YAML refuses and Claude Code accepts", () => {
    const text = '---\nname: "java"\ndescription: Use when: writing Java\n---\nBody';

    expect(readSkill(FOLDER, text)).toMatchObject({
      name: "java",
      description: "Use when: writing Java",
    });
  });

  it("reads a description on several lines", () => {
    const text = "---\nname: java\ndescription: >\n  How we\n  write Java\n---\n";

    expect(readSkill(FOLDER, text).description).toBe("How we write Java");
  });

  it("cuts a long description, which is only shown", () => {
    const text = `---\nname: java\ndescription: ${"a".repeat(2000)}\n---\n`;

    expect(readSkill(FOLDER, text).description).toHaveLength(1024);
  });

  it.each(["Body only", "---\nname: java\n---\n", "---\nname: java\ndescription: ' '\n---\n"])(
    "refuses a skill without a description",
    (text) => {
      expect(() => readSkill(FOLDER, text)).toThrow(
        "`skills/java/conventions/SKILL.md`: `description` is missing",
      );
    },
  );

  it.each(["../x", "a/b", "two words", "-a", "a".repeat(65)])("refuses the name %j", (name) => {
    const text = `---\nname: ${name}\ndescription: d\n---\n`;

    expect(() => readSkill(FOLDER, text)).toThrow(
      "`skills/java/conventions/SKILL.md`: `name` must hold letters, digits, dots, dashes and underscores, 64 at most",
    );
  });
});
