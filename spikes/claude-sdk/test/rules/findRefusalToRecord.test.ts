import { describe, expect, it } from "vitest";

import { findRefusalToRecord } from "../../rules.ts";
import { outcome, stop, textBlock } from "../helpers.ts";

/** The result of a turn that ended on an error. */
const FAILED = { subtype: "success", isError: true, details: [] };

describe("findRefusalToRecord", () => {
  it("lets a turn that succeeded be written", () => {
    expect(findRefusalToRecord("success", outcome(), "", undefined)).toBeUndefined();
  });

  it.each([
    ["ended on an error", outcome({ result: FAILED })],
    ["has no result", outcome({ result: null })],
    ["timed out", outcome({ didTimeOut: true })],
  ])("refuses a turn that %s", (_, failed) => {
    expect(findRefusalToRecord("success", failed, "", undefined)).toBeDefined();
  });

  it("asks a tool turn for a tool that ran", () => {
    const ran = outcome({ didToolRun: true });

    expect(findRefusalToRecord("tool", ran, "", undefined)).toBeUndefined();
    expect(findRefusalToRecord("tool", outcome(), "", undefined)).toBeDefined();
  });

  it("lets a turn stopped during its tool be written", () => {
    const stopped = outcome({ result: FAILED, stop: stop() });

    expect(findRefusalToRecord("stop", stopped, "", undefined)).toBeUndefined();
  });

  it.each([
    ["was not stopped", outcome()],
    ["ran no tool when stopped", outcome({ stop: stop({ wasToolRunning: false }) })],
    ["needed the abort", outcome({ stop: stop({ needed5sAbort: true }) })],
    ["could not be interrupted", outcome({ stop: stop({ interruptError: "Error" }) })],
    ["timed out", outcome({ stop: stop(), didTimeOut: true })],
  ])("refuses a stop scenario that %s", (_, failed) => {
    expect(findRefusalToRecord("stop", failed, "", undefined)).toBeDefined();
  });

  it("expects the wrong token to be refused", () => {
    const refused = outcome({ result: FAILED, isTokenRefused: true });

    expect(findRefusalToRecord("refused-token", refused, "", undefined)).toBeUndefined();
  });

  it.each([
    ["another error", outcome({ result: FAILED })],
    ["a success", outcome()],
  ])("refuses %s in place of the refused token", (_, other) => {
    expect(findRefusalToRecord("refused-token", other, "", undefined)).toBeDefined();
  });

  it("refuses a recording with a secret cut over its deltas", () => {
    const recording = textBlock(0, ["jane.doe@mail.example", ".org"]);

    expect(findRefusalToRecord("success", outcome(), recording, undefined)).toContain("deltas");
  });
});
