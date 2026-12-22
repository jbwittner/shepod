import { describe, expect, it } from "vitest";

import { readSubagent } from "../../../src/configuration/subagent.ts";

const PATH = "profiles/dev/agents/reviewer.md";

/** Reads a sub-agent whose header has these lines after its name and its description. */
function read(...lines: string[]): ReturnType<typeof readSubagent> {
  const header = ["name: reviewer", "description: Reviews", ...lines].join("\n");
  return readSubagent(PATH, `---\n${header}\n---\nYou review.\n`);
}

describe("readSubagent", () => {
  it("writes the file again from the values that were checked", () => {
    const subagent = read(
      "tools: [Read, Grep]",
      "disallowedTools: Bash, Write",
      "model: opus",
      "effort: low",
      "maxTurns: 5",
      "skills: java",
    );

    expect(subagent).toEqual({
      name: "reviewer",
      description: "Reviews",
      document: [
        "---",
        "name: reviewer",
        "description: Reviews",
        "tools:",
        "  - Read",
        "  - Grep",
        "disallowedTools: Bash, Write",
        "model: opus",
        "effort: low",
        "maxTurns: 5",
        "skills: java",
        "---",
        "You review.",
        "",
      ].join("\n"),
    });
  });

  it.each(["hooks: {}", "mcpServers: {}", "permissionMode: plan", "isolation: worktree"])(
    "refuses %s",
    (line) => {
      const field = line.split(":")[0] ?? "";

      expect(() => read(line)).toThrow(`\`${PATH}\`: unknown setting \`${field}\``);
    },
  );

  it.each(["tools:", 'tools: ""', "tools: []", "tools: [' ']", "disallowedTools: []"])(
    "refuses %s, which could mean every tool",
    (line) => {
      expect(() => read(line)).toThrow(`\`${PATH}\`: \``);
    },
  );

  it("refuses a file without a header, and one that is not valid YAML", () => {
    expect(() => readSubagent(PATH, "You review.")).toThrow(`\`${PATH}\`: settings are expected`);
    expect(() => read("tools: Read: Grep")).toThrow(`\`${PATH}\`: invalid YAML at line 4`);
  });

  it("refuses a name that is not one of a file, and a missing description", () => {
    expect(() => readSubagent(PATH, "---\nname: ../x\ndescription: d\n---\n")).toThrow(
      `\`${PATH}\`: \`name\` has an unsupported format`,
    );
    expect(() => readSubagent(PATH, "---\nname: x\n---\n")).toThrow(
      `\`${PATH}\`: \`description\` is missing`,
    );
  });
});
