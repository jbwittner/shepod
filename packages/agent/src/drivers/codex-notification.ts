/** The notifications of Codex that are read; every other one is ignored, and none is logged. */
export const CodexNotification = {
  turnStarted: "turn/started",
  turnCompleted: "turn/completed",
  textDelta: "item/agentMessage/delta",
  itemStarted: "item/started",
  itemCompleted: "item/completed",
  modelRerouted: "model/rerouted",
  usageUpdated: "thread/tokenUsage/updated",
  error: "error",
} as const;
