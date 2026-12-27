import type { Subagent } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { codexSubagentFiles } from "../../../src/drivers/codex-subagent-files.ts";
import { subagentOf } from "../../helpers.ts";

/** The text of the only file written for this sub-agent. */
function documentOf(subagent: Subagent): string {
  const [file] = codexSubagentFiles([subagent]);
  return Buffer.from(file?.content ?? "", "base64").toString();
}

describe("codexSubagentFiles", () => {
  it("writes the fields under the names that Codex gives them", () => {
    const subagent = subagentOf({ model: "gpt-6-sol", effort: "low" });

    expect(documentOf(subagent)).toBe(
      [
        'name = "reviewer"',
        'description = "Reviews"',
        'model = "gpt-6-sol"',
        'model_reasoning_effort = "low"',
        String.raw`developer_instructions = "You review.\n"`,
        "",
      ].join("\n"),
    );
  });

  it("leaves out what the sub-agent does not say, and blank instructions, which Codex refuses", () => {
    expect(documentOf(subagentOf({ instructions: " \n" }))).toBe(
      'name = "reviewer"\ndescription = "Reviews"\n',
    );
  });

  it("gives one file for each sub-agent, named after it", () => {
    const files = codexSubagentFiles([subagentOf({ name: "a" }), subagentOf({ name: "b" })]);

    expect(files.map(({ path, isExecutable }) => [path, isExecutable])).toEqual([
      ["agents/a.toml", false],
      ["agents/b.toml", false],
    ]);
    expect(codexSubagentFiles([])).toEqual([]);
  });

  it("keeps each text on its own line, without any character that TOML refuses", () => {
    const text = 'Say "no"\nmodel = "other"\r\n\\ \u0000 \u007f é';
    const document = documentOf(subagentOf({ instructions: text }));

    expect(document.split("\n")[2]).toBe(
      String.raw`developer_instructions = "Say \"no\"\nmodel = \"other\"\r\n\\ \u0000 \u007f é"`,
    );
  });

  it("refuses the model of another provider, without quoting it", () => {
    expect(() => codexSubagentFiles([subagentOf({ model: "claude-opus-5" })])).toThrow(
      "a sub-agent uses a model that codex does not have",
    );
  });
});
