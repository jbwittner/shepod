import { join } from "node:path";

import { z } from "zod";

import { AgentMessageSchema, CoreMessageSchema, HelloSchema } from "../src/index.ts";

/** The folder of the committed contracts, one file per version. */
export const CONTRACTS_FOLDER = join(import.meta.dirname, "../contracts");

/** The committed file of this version of the core ↔ agent contract. */
export function contractFile(version: number): string {
  return join(CONTRACTS_FOLDER, `agent-protocol.v${version}.schema.json`);
}

/**
 * The JSON Schemas of the messages between the core and the agents, as they are sent. The checks
 * written in code (`refine`) are not in them: a change of one of those does not show here.
 */
export function contractJsonSchema(): Record<string, object> {
  return {
    hello: z.toJSONSchema(HelloSchema, { io: "input" }),
    coreMessage: z.toJSONSchema(CoreMessageSchema, { io: "input" }),
    agentMessage: z.toJSONSchema(AgentMessageSchema, { io: "input" }),
  };
}
