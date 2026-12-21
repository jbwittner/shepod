import { afterEach, describe, expect, it, vi } from "vitest";
import { JsonLogger } from "../../../src/common/json-logger.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("JsonLogger.log", () => {
  it("writes one JSON line with level info, the message and Nest's context", () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    new JsonLogger().log("Mapped {/livez, GET} route", "RouterExplorer");
    expect(output).toHaveBeenCalledTimes(1);
    const line: unknown = JSON.parse(String(output.mock.calls[0]?.[0]));
    expect(line).toMatchObject({
      level: "info",
      msg: "Mapped {/livez, GET} route",
      context: "RouterExplorer",
    });
  });
});
