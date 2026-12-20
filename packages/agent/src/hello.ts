import { type Hello, HelloSchema, PROTOCOL_VERSION } from "@shepod/agent-protocol";

/** The hello message an agent sends to the core when it opens the WebSocket. */
export function helloMessage(agent: string, agentVersion: string, instanceId: string): Hello {
  return HelloSchema.parse({
    type: "hello",
    agent,
    protocolVersion: PROTOCOL_VERSION,
    agentVersion,
    instanceId,
  });
}
