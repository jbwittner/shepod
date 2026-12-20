import { type Hello, HelloSchema, MessageType, PROTOCOL_VERSION } from "@jbwittner/agent-protocol";

/** The hello this agent sends when it opens the WebSocket; throws when the name is invalid. */
export function helloMessage(agent: string, agentVersion: string, instanceId: string): Hello {
  return HelloSchema.parse({
    type: MessageType.hello,
    agent,
    protocolVersion: PROTOCOL_VERSION,
    agentVersion,
    instanceId,
  });
}
