import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type AgentConnection, AgentRegistry } from "./registry.ts";

function tokensDir(tokens: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "shepod-tokens-"));
  for (const [agent, token] of Object.entries(tokens))
    writeFileSync(join(dir, agent), `${token}\n`);
  return dir;
}

function connection(instanceId: string): AgentConnection {
  return { instanceId, agentVersion: "0.0.0", protocolVersion: 1, close: vi.fn() };
}

describe("AgentRegistry", () => {
  it("knows the agents of core_tokens/ and ignores other entries", () => {
    const registry = new AgentRegistry(tokensDir({ demo: "a", other: "b", "..data": "c" }));
    expect(registry.knownAgents()).toEqual(["demo", "other"]);
  });

  it("finds the agent of a token, and nothing for an unknown or empty token", () => {
    const registry = new AgentRegistry(tokensDir({ demo: "secret-demo", other: "secret-other" }));
    expect(registry.authenticate("secret-other")).toBe("other");
    expect(registry.authenticate("nope")).toBeUndefined();
    expect(registry.authenticate("")).toBeUndefined();
    expect(registry.authenticate(undefined)).toBeUndefined();
  });

  it("knows no agent when the folder is missing", () => {
    expect(new AgentRegistry("/nonexistent").knownAgents()).toEqual([]);
  });

  it("refuses a second instance while the first is online", () => {
    const registry = new AgentRegistry(tokensDir({ demo: "t" }));
    expect(registry.accept("demo", connection("i1")).ok).toBe(true);
    expect(registry.accept("demo", connection("i2"))).toEqual({
      ok: false,
      reason: "this agent is already connected from another instance",
    });
  });

  it("lets the same instance replace its connection, closing the old one", () => {
    const registry = new AgentRegistry(tokensDir({ demo: "t" }));
    const first = connection("i1");
    registry.accept("demo", first);
    expect(registry.accept("demo", connection("i1")).ok).toBe(true);
    expect(first.close).toHaveBeenCalled();
  });

  it("accepts another instance once the first is released, and lists the states", () => {
    const registry = new AgentRegistry(tokensDir({ demo: "t", other: "u" }));
    const first = connection("i1");
    registry.accept("demo", first);
    expect(registry.list()).toMatchObject([
      { name: "demo", state: "online", agentVersion: "0.0.0", needsUpdate: false },
      { name: "other", state: "offline" },
    ]);
    registry.release("demo", first);
    expect(registry.list()[0]).toMatchObject({ name: "demo", state: "offline" });
    expect(registry.accept("demo", connection("i2")).ok).toBe(true);
  });
});
