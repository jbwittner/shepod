import { describe, expect, it } from "vitest";

import { readCommands } from "../../../src/drivers/claude-commands.ts";
import { assistantMessage, resultMessage } from "../../helpers.ts";

describe("readCommands", () => {
  it("gives the whole command of each use of Bash, by its id", () => {
    const message = assistantMessage([
      { type: "tool_use", id: "one", name: "Bash", input: { command: "cd /tmp\nls" } },
      { type: "tool_use", id: "two", name: "Read", input: { file_path: "/a" } },
      { type: "tool_use", id: "three", name: "Bash", input: { command: "pwd" } },
    ]);
    expect([...readCommands(message)]).toEqual([
      ["one", "cd /tmp\nls"],
      ["three", "pwd"],
    ]);
  });

  it.each([undefined, null, "ls", {}, { command: 3 }])("gives none for the input %j", (input) => {
    const message = assistantMessage([{ type: "tool_use", id: "one", name: "Bash", input }]);
    expect(readCommands(message).size).toBe(0);
  });

  it("gives none for another message", () => {
    expect(readCommands(resultMessage()).size).toBe(0);
  });
});
