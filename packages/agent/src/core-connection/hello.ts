import {
  cutText,
  type Hello,
  HelloSchema,
  MessageType,
  MISSING_ITEM_MAX_LENGTH,
  PROTOCOL_VERSION,
} from "@jbwittner/shepod-common";

/**
 * The hello this agent sends when it opens the WebSocket, with the names of what it lacks to work;
 * throws when the agent's name is invalid.
 */
export function helloMessage(
  agent: string,
  agentVersion: string,
  instanceId: string,
  missing: string[],
): Hello {
  return HelloSchema.parse({
    type: MessageType.hello,
    agent,
    protocolVersion: PROTOCOL_VERSION,
    agentVersion,
    instanceId,
    // Cut, since an item may name a long path: refused, it would prevent the agent from starting.
    missing: missing.map((item) => cutText(item, MISSING_ITEM_MAX_LENGTH)),
  });
}
