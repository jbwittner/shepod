import { afterEach, describe, expect, it } from "vitest";

import { AgentSocketService } from "../../../src/agents/agent-socket.service.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, exchange, helloOf, type RunningCore, startCore } from "../../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("AgentSocketService.onApplicationBootstrap", () => {
  it("accepts an agent's hello on the agent port once the core started", async () => {
    core = await startCore({ registry: new AgentRegistry(agentTokens({ demo: "token-demo" })) });
    const port = core.app.get(AgentSocketService).port;
    const result = await exchange(`ws://127.0.0.1:${port}`, "token-demo", helloOf());
    expect(result.welcome).toMatchObject({ type: "welcome" });
  });
});
