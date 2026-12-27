import { describe, expect, it } from "vitest";

import { readCommandEnd } from "../../../src/drivers/claude-commands.ts";

/** What Claude Code gives after a command that succeeded, with these fields. */
function success(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { stdout: "out", stderr: "", interrupted: false, isImage: false, ...fields };
}

describe("readCommandEnd", () => {
  it("gives the output of a command that succeeded, an empty one included", () => {
    expect(readCommandEnd(success())).toStrictEqual({ output: "out" });
    expect(readCommandEnd(success({ stdout: "" }))).toStrictEqual({ output: "" });
  });

  it("gives the error output apart, when Claude Code does", () => {
    expect(readCommandEnd(success({ stderr: "careful" }))).toStrictEqual({
      output: "out",
      error: "careful",
    });
  });

  it("says that Claude Code cut a long output, whose whole text is in a file", () => {
    expect(readCommandEnd(success({ persistedOutputPath: "/a/b.txt" }))).toStrictEqual({
      output: "out",
      isOutputCut: true,
    });
  });

  it.each([{ isImage: true }, { backgroundTaskId: "b1" }])(
    "gives no output for %j: it is not known",
    (fields) => {
      expect(readCommandEnd(success(fields))).toStrictEqual({});
    },
  );

  it("reads the exit code and the output of a command that failed", () => {
    expect(readCommandEnd("Error: Exit code 3\nout\nerr")).toStrictEqual({
      output: "out\nerr",
      exitCode: 3,
    });
    expect(readCommandEnd("Error: Exit code 1")).toStrictEqual({ output: "", exitCode: 1 });
  });

  it("says that Claude Code cut the output of a command that failed", () => {
    const output = "1\n2\n\n\n... [20012 characters truncated] ...\n\n8\n9";
    expect(readCommandEnd(`Error: Exit code 2\n${output}`)).toStrictEqual({
      output,
      exitCode: 2,
      isOutputCut: true,
    });
  });

  it("gives any other error apart from the output, which is not known", () => {
    expect(readCommandEnd("Error: Permission to use Bash was denied.")).toStrictEqual({
      error: "Permission to use Bash was denied.",
    });
  });

  it.each([undefined, null, 3, "User rejected tool use", {}, { stdout: 1 }, []])(
    "gives nothing for %j: a stop, or a form that is not known",
    (result) => {
      expect(readCommandEnd(result)).toStrictEqual({});
    },
  );
});
