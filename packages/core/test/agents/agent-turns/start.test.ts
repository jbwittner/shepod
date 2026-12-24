import { TURNS_PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import {
  agentTokens,
  configurationUnderTest,
  defaultConfiguration,
  spyListener,
  turnStartOf,
  turnsUnderTest,
} from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentTurns.start", () => {
  it("sends the turn on the agent's connection", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    expect(turns.start("demo", turn, spyListener())).toBe(true);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });

  it("does not take a turn for an agent that is offline", () => {
    const turns = new AgentTurns(
      new AgentRegistry(agentTokens({ demo: "t" })),
      defaultConfiguration(),
    );
    expect(turns.start("demo", turnStartOf(), spyListener())).toBe(false);
  });

  it("gives the turn to an agent that is not ready, which says why it fails", () => {
    const { turns, connection } = turnsUnderTest({ missing: ["HOME"] });
    const turn = turnStartOf();
    expect(turns.start("demo", turn, spyListener())).toBe(true);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });

  it("does not take a turn for an agent that is too old, ready or not", () => {
    const { turns, connection } = turnsUnderTest({
      protocolVersion: TURNS_PROTOCOL_VERSION - 1,
      missing: ["HOME"],
    });
    expect(turns.start("demo", turnStartOf(), spyListener())).toBe(false);
    expect(connection.send).not.toHaveBeenCalled();
  });

  it("takes a turn whatever the configuration says by now: the turn carries its own", async () => {
    const { service } = configurationUnderTest("{}");
    await service.check();
    const { turns } = turnsUnderTest({}, service);
    expect(turns.start("demo", turnStartOf(), spyListener())).toBe(true);
  });

  it("does not take a turn it cannot send, and never calls its listener afterwards", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { turns, connection } = turnsUnderTest({
      send: () => {
        throw new Error("socket not open");
      },
    });
    const listener = spyListener();
    expect(turns.start("demo", turnStartOf(), listener)).toBe(false);
    turns.lose(connection);
    expect(listener.onLost).not.toHaveBeenCalled();
  });
});
