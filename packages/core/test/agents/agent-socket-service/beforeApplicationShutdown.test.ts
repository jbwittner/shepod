import { describe, expect, it } from "vitest";
import WebSocket from "ws";

import { AgentSocketService } from "../../../src/agents/agent-socket.service.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, helloOf, startCore } from "../../helpers.ts";

describe("AgentSocketService.beforeApplicationShutdown", () => {
  it("closes the agents' connections with goingAway when the core shuts down", async () => {
    const core = await startCore({
      registry: new AgentRegistry(agentTokens({ demo: "token-demo" })),
    });
    const port = core.app.get(AgentSocketService).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
      headers: { authorization: "Bearer token-demo" },
    });
    const closeCode = new Promise<number>((resolve) => {
      ws.on("close", (code) => {
        resolve(code);
      });
    });
    await new Promise<void>((resolve) => {
      ws.on("open", () => {
        ws.send(JSON.stringify(helloOf()));
      });
      ws.on("message", () => {
        resolve();
      });
    });
    await core.close();
    expect(await closeCode).toBe(1001);
  });
});
