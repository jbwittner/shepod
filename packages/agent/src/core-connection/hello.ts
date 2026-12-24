import {
  type AgentProviderValue,
  cutText,
  type Hello,
  HelloSchema,
  MessageType,
  MISSING_ITEM_MAX_LENGTH,
  PROTOCOL_VERSION,
} from "@jbwittner/shepod-common";

/** What the agent lacks, each item cut at the contract's bound, since one may name a long path. */
export function cutMissing(missing: string[]): string[] {
  return missing.map((item) => cutText(item, MISSING_ITEM_MAX_LENGTH));
}

/**
 * The hello this agent sends when it opens the WebSocket, with what it lacks to work; it names a model
 * only with its provider. Throws when the agent's name is invalid.
 */
export function helloMessage(
  agent: string,
  agentVersion: string,
  instanceId: string,
  missing: string[],
  provider: AgentProviderValue | undefined,
  model: string | undefined,
): Hello {
  const hello: Hello = {
    type: MessageType.hello,
    agent,
    protocolVersion: PROTOCOL_VERSION,
    agentVersion,
    instanceId,
    // Refused, a long item would prevent the agent from connecting.
    missing: cutMissing(missing),
  };
  if (provider !== undefined) {
    hello.provider = provider;
    // Only here: without a provider, the model was not checked, and may be a token given by mistake.
    if (model !== undefined) {
      hello.model = model;
    }
  }
  return HelloSchema.parse(hello);
}
