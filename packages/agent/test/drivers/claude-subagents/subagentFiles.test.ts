import type { Subagent } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { subagentFiles } from "../../../src/drivers/claude-subagents.ts";
import { subagentOf } from "../../helpers.ts";

/** The text of the only file written for this sub-agent. */
function documentOf(subagent: Subagent): string {
  const [file] = subagentFiles([subagent]);
  return Buffer.from(file?.content ?? "", "base64").toString();
}

/** What Claude Code reads in the header of this document: all that comes before the next three dashes. */
function headerOf(document: string): unknown {
  return parse(document.split("---")[1] ?? "");
}

describe("subagentFiles", () => {
  it("gives Claude Code the same bytes as the core wrote, for a sub-agent with every field", () => {
    const subagent = subagentOf({
      tools: ["Read", "Grep"],
      disallowedTools: "Bash, Write",
      model: "opus",
      effort: "low",
      maxTurns: 5,
      skills: "java",
    });

    expect(documentOf(subagent)).toBe(
      [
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
    );
  });

  it("gives one file for each sub-agent, named after it", () => {
    const files = subagentFiles([subagentOf({ name: "a" }), subagentOf({ name: "b" })]);

    expect(files.map(({ path, isExecutable }) => [path, isExecutable])).toEqual([
      ["agents/a.md", false],
      ["agents/b.md", false],
    ]);
    expect(subagentFiles([])).toEqual([]);
  });

  it.each([
    "Reviews: a change",
    "Reviews \"this\" and 'that'",
    "Reviews\ntools: Bash",
    "Reviews\n\n  a change # now\n",
    `Reviews ${"a long change ".repeat(20)}`,
  ])("keeps the limits that follow the description %j, which is read back identical", (text) => {
    const { instructions, ...settings } = subagentOf({
      description: text,
      tools: "Read",
      disallowedTools: ["Bash"],
      maxTurns: 5,
    });

    const document = documentOf({ ...settings, instructions });

    expect(headerOf(document)).toEqual(settings);
    expect(document.endsWith(`\n---\n${instructions}`)).toBe(true);
  });

  it.each<Partial<Subagent>>([
    { name: "a---b" },
    { description: "secret --- x" },
    { description: "secret\n---\nx" },
    { tools: ["Read", "secret---x"] },
    { model: "secret---x" },
  ])("refuses three dashes in %j, where Claude Code would stop reading the limits", (fields) => {
    const subagent = subagentOf(fields);

    expect(() => subagentFiles([subagent])).toThrow("a setting of a sub-agent holds three dashes");
    expect(() => subagentFiles([subagent])).not.toThrow(/secret/);
  });

  it("accepts three dashes in the instructions, which come after the limits", () => {
    const document = documentOf(subagentOf({ tools: "Read", instructions: "One\n---\nTwo" }));

    expect(document).toBe(
      "---\nname: reviewer\ndescription: Reviews\ntools: Read\n---\nOne\n---\nTwo",
    );
  });

  it("refuses the model of another provider without quoting it, and accepts an alias", () => {
    expect(() => subagentFiles([subagentOf({ model: "gpt-5.5" })])).toThrow(
      "a sub-agent uses a model that claude-code does not have",
    );
    expect(() => subagentFiles([subagentOf({ model: "gpt-5.5" })])).not.toThrow(/gpt/);
    expect(documentOf(subagentOf({ model: "sonnet" }))).toContain("\nmodel: sonnet\n");
  });
});
