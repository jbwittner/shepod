import { afterEach, describe, expect, it, vi } from "vitest";

import { isRunning, startCodexProgram } from "../../helpers.ts";

/** The time that Codex has to end by itself. */
const EXIT_TIMEOUT_MS = 10_000;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("CodexProcess.close", () => {
  it("ends Codex by the end of its input, and what it started, without a word", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { codex, inspected } = await startCodexProgram();
    await codex.close();
    await codex.ended;
    expect(isRunning(inspected.processId)).toBe(false);
    await vi.waitFor(() => {
      expect(isRunning(inspected.childId)).toBe(false);
    });
    expect(log).not.toHaveBeenCalled();
  });

  it("kills the group of a Codex that goes on after 10 s", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { codex, inspected } = await startCodexProgram({ ignoresInputEnd: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const kill = vi.spyOn(process, "kill");
    const closed = codex.close();
    vi.advanceTimersByTime(EXIT_TIMEOUT_MS - 1);
    expect(kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(kill).toHaveBeenCalledWith(-inspected.processId, "SIGKILL");
    await closed;
    vi.useRealTimers();
    expect(isRunning(inspected.processId)).toBe(false);
    await vi.waitFor(() => {
      expect(isRunning(inspected.childId)).toBe(false);
    });
    expect(String(log.mock.calls[0]?.[0])).toContain("killed");
  });

  it("rejects the pending requests", async () => {
    const { codex } = await startCodexProgram();
    const pending = codex.client.request("turn/start", {});
    const failure = expect(pending).rejects.toThrow("codex ended during turn/start");
    await codex.close();
    await failure;
  });

  it("can be called several times, also once Codex has ended", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { codex } = await startCodexProgram();
    await codex.client.request("end", {});
    await codex.ended;
    await Promise.all([codex.close(), codex.close()]);
    await codex.close();
  });
});
