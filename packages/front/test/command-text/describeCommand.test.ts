import type { KeptText } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { describeCommand } from "../../src/lib/command-text.ts";

/** A text that was kept whole. */
function whole(start: string): KeptText {
  return { start, omitted: 0, end: "" };
}

const command = whole("ls -l");

describe("describeCommand", () => {
  it("gives the command, its output and its error, in this order", () => {
    const details = { command, output: whole("a.txt\n"), error: whole("careful"), exitCode: 2 };
    expect(describeCommand(details, false)).toEqual({
      blocks: [
        { label: "Command", start: "ls -l", end: "", isError: false },
        { label: "Output", start: "a.txt\n", end: "", isError: false },
        { label: "Error", start: "careful", end: "", isError: true },
      ],
      notices: ["Exit code: 2"],
    });
  });

  it("says how many characters were left out between the two ends", () => {
    const output = { start: "first", omitted: 184_320, end: "last" };
    const { blocks } = describeCommand({ command, output, exitCode: 0 }, false);
    expect(blocks[1]).toEqual({
      label: "Output",
      start: "first",
      cut: "Output cut: 184,320 characters not kept",
      end: "last",
      isError: false,
    });
  });

  it("joins the two ends of a text of which nothing is missing", () => {
    const output = { start: "one li", omitted: 0, end: "ne" };
    expect(describeCommand({ command, output }, false).blocks[1]).toEqual({
      label: "Output",
      start: "one line",
      end: "",
      isError: false,
    });
  });

  it("counts one character in the singular, and names the text that was cut", () => {
    const { blocks } = describeCommand({ command: { ...command, omitted: 1 } }, true);
    expect(blocks[0]?.cut).toBe("Command cut: 1 character not kept");
  });

  it.each([
    ["the command printed nothing", { command, output: whole("") }, false, "No output."],
    ["the output is not known", { command }, false, "The output was not kept."],
    ["the command runs", { command }, true, "The output shows here once the command ends."],
    [
      "nothing was kept",
      {},
      false,
      "No details were kept for this command: it ran before this feature, with an older agent, " +
        "or while the core was away.",
    ],
  ])("says so when %s", (_, details, isRunning, notice) => {
    const { blocks, notices } = describeCommand(details, isRunning);
    expect(notices).toEqual([notice]);
    expect(blocks.map(({ label }) => label)).not.toContain("Output");
  });

  it("says that the provider had already cut the output", () => {
    const details = { command, output: whole("1\n2"), isOutputCut: true };
    expect(describeCommand(details, false).notices).toEqual([
      "This output was already cut before it reached Shepod: some of it is missing.",
    ]);
  });

  it("says nothing of a missing output when there is an error", () => {
    expect(describeCommand({ command, error: whole("refused") }, false).notices).toEqual([]);
  });

  it("shows the output alone when the start of the command was not kept", () => {
    const { blocks, notices } = describeCommand({ output: whole("a") }, false);
    expect(blocks.map(({ label }) => label)).toEqual(["Output"]);
    expect(notices).toEqual([]);
  });
});
