import { PROFILE_BYTES_MAX } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { readSubagent } from "../../../src/configuration/subagent.ts";

const PATH = "profiles/dev/agents/reviewer.md";

/** Reads a sub-agent whose header has these lines after its name and its description. */
function read(...lines: string[]): ReturnType<typeof readSubagent> {
  const header = ["name: reviewer", "description: Reviews", ...lines].join("\n");
  return readSubagent(PATH, `---\n${header}\n---\nYou review.\n`);
}

describe("readSubagent", () => {
  it("gives the settings that were checked and the instructions", () => {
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
      tools: ["Read", "Grep"],
      disallowedTools: "Bash, Write",
      model: "opus",
      effort: "low",
      maxTurns: 5,
      skills: "java",
      instructions: "You review.\n",
    });
  });

  it("gives a sub-agent without instructions, as an empty text", () => {
    expect(readSubagent(PATH, "---\nname: a\ndescription: d\n---\n")).toEqual({
      name: "a",
      description: "d",
      instructions: "",
    });
  });

  it.each([
    "instructions: x",
    "hooks: {}",
    "mcpServers: {}",
    "permissionMode: plan",
    "isolation: worktree",
  ])("refuses %s", (line) => {
    const field = line.split(":")[0] ?? "";

    expect(() => read(line)).toThrow(`\`${PATH}\`: unknown setting \`${field}\``);
  });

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

  it.each([
    ["description: Reviews", "model: a---b"],
    ['description: "Reviews --- x"', "tools: Read"],
    ["description: Reviews", 'tools: "Read---x"'],
    ["description: |\n  Reviews\n  ---\n  x", "tools: Read"],
  ])(
    "refuses three dashes in the header, where Claude Code would stop reading it: %s",
    (...lines) => {
      const text = `---\nname: reviewer\n${lines.join("\n")}\n---\nYou review.`;

      expect(() => readSubagent(PATH, text)).toThrow(
        `\`${PATH}\`: no setting may hold three dashes`,
      );
    },
  );

  it("refuses three dashes in the name", () => {
    expect(() => readSubagent(PATH, "---\nname: a---b\ndescription: d\n---\n")).toThrow(
      `\`${PATH}\`: no setting may hold three dashes`,
    );
  });

  it("refuses a file that is too large once written again", () => {
    const body = "x".repeat(PROFILE_BYTES_MAX - 30);

    expect(() => readSubagent(PATH, `---\nname: a\ndescription: d\n---\n${body}`)).toThrow(
      `\`${PATH}\` is larger than 1 MiB`,
    );
  });
});
