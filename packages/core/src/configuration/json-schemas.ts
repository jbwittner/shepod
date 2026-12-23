import { ProfileSettingsSchema } from "@jbwittner/shepod-common";
import { z } from "zod";

import { AgentEntrySchema, RootFileSchema } from "./read-configuration.ts";

/** A schema of what a file holds as it is written: a setting with a default may be left out. */
const AS_WRITTEN: z.core.ToJSONSchemaParams = { io: "input" };

/** The JSON Schema of shepod.yaml for the editors, with every agent's entry checked at once. */
export function rootFileJsonSchema(): object {
  // The core keeps the entries unknown, so that a wrong one only concerns its own agent.
  const editorSchema = RootFileSchema.extend({
    agents: z.record(z.string(), AgentEntrySchema),
  });
  return z.toJSONSchema(editorSchema, AS_WRITTEN);
}

/** The JSON Schema of a profile.yaml for the editors. */
export function profileJsonSchema(): object {
  return z.toJSONSchema(ProfileSettingsSchema, AS_WRITTEN);
}
