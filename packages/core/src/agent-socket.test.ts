import { mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloseCode, type Hello, PROTOCOL_VERSION, WelcomeSchema } from "@shepod/agent-protocol";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { type AgentServer, createAgentServer } from "./agent-socket.ts";
import { AgentRegistry } from "./registry.ts";

let agents: AgentServer | undefined;

afterEach(async () => {
  await agents?.close();
  agents = undefined;
});

async function start(): Promise<{ url: string; registry: AgentRegistry }> {
  const dir = mkdtempSync(join(tmpdir(), "shepod-tokens-"));
  writeFileSync(join(dir, "demo"), "token-demo");
  const registry = new AgentRegistry(dir);
  agents = createAgentServer(registry);
  await new Promise<void>((resolve) => agents?.server.listen(0, "127.0.0.1", resolve));
  const { port } = agents.server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}`, registry };
}

function hello(overrides: Partial<Hello> = {}): Hello {
  return {
    type: "hello",
    agent: "demo",
    protocolVersion: PROTOCOL_VERSION,
    agentVersion: "0.0.0",
    instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    ...overrides,
  };
}

/** Opens a connection, sends the hello, and resolves with the first message or the close. */
function exchange(
  url: string,
  token: string,
  message: Hello,
): Promise<{ welcome?: unknown; code?: number; status?: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
    ws.on("open", () => ws.send(JSON.stringify(message)));
    ws.on("message", (data) => resolve({ welcome: JSON.parse(data.toString()) }));
    ws.on("close", (code) => resolve({ code }));
    ws.on("unexpected-response", (_req, res) => resolve({ status: res.statusCode }));
  });
}

describe("agent WebSocket", () => {
  it("welcomes an agent with its token and a valid hello, and lists it online", async () => {
    const { url, registry } = await start();
    const result = await exchange(url, "token-demo", hello());
    expect(WelcomeSchema.parse(result.welcome)).toEqual({
      type: "welcome",
      protocolVersion: PROTOCOL_VERSION,
    });
    expect(registry.list()).toMatchObject([{ name: "demo", state: "online" }]);
  });

  it("refuses an unknown token with 401", async () => {
    const { url } = await start();
    expect(await exchange(url, "wrong", hello())).toEqual({ status: 401 });
  });

  it("refuses a hello that names another agent than the token", async () => {
    const { url } = await start();
    expect(await exchange(url, "token-demo", hello({ agent: "other" }))).toEqual({
      code: CloseCode.invalidHello,
    });
  });

  it("refuses an incompatible contract version", async () => {
    const { url } = await start();
    const result = await exchange(
      url,
      "token-demo",
      hello({ protocolVersion: PROTOCOL_VERSION + 1 }),
    );
    expect(result).toEqual({ code: CloseCode.incompatibleVersion });
  });

  it("refuses a second instance of a connected agent", async () => {
    const { url } = await start();
    await exchange(url, "token-demo", hello());
    const second = await exchange(
      url,
      "token-demo",
      hello({ instanceId: "9b2f1c3e-1111-4a2b-8c3d-123456789abc" }),
    );
    expect(second).toEqual({ code: CloseCode.alreadyConnected });
  });
});
