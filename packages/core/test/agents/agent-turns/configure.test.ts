import { TURNS_PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  configurationUnderTest,
  NEXT_COMMIT,
  profileWithSubagent,
  turnsUnderTest,
} from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentTurns.configure", () => {
  it("gives an online agent its configuration, and again when a new version is read", async () => {
    const { service, source } = configurationUnderTest("{ demo: { profile: base } }");
    const { turns, connection } = turnsUnderTest({}, service);
    turns.configure("demo");
    expect(connection.configure).not.toHaveBeenCalled();

    await service.check();
    expect(connection.configure).toHaveBeenCalledTimes(1);
    source.commit = NEXT_COMMIT;
    await service.check();
    expect(connection.configure).toHaveBeenLastCalledWith(
      expect.objectContaining({ commit: NEXT_COMMIT }),
    );
    turns.configure("demo");
    expect(connection.configure).toHaveBeenCalledTimes(3);
  });

  it("gives nothing to an agent that is offline, too old, or wrongly configured", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: missing } }");
    const wrong = turnsUnderTest({}, service);
    await service.check();
    const good = configurationUnderTest("{ demo: { profile: base } }");
    const old = turnsUnderTest({ protocolVersion: TURNS_PROTOCOL_VERSION - 1 }, good.service);
    await good.service.check();
    old.turns.configure("other");

    expect(wrong.connection.configure).not.toHaveBeenCalled();
    expect(old.connection.configure).not.toHaveBeenCalled();
  });

  it("gives nothing to an agent whose sub-agent uses the model of another provider", async () => {
    const files = profileWithSubagent("model: gpt-5.5");
    const { service } = configurationUnderTest("{ demo: { profile: p } }", files);
    const { connection } = turnsUnderTest({}, service);
    await service.check();

    expect(connection.configure).not.toHaveBeenCalled();
  });

  it("does not fail on a connection that is closing: the next one gets the configuration", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { service } = configurationUnderTest("{ demo: { profile: base } }");
    const configure = vi.fn(() => {
      throw new Error("socket not open");
    });
    turnsUnderTest({ configure }, service);

    expect(await service.check()).toBe("new_version");
    expect(configure).toHaveBeenCalledTimes(1);
  });
});
