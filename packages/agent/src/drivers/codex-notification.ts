/** The notifications of Codex that are read; every other one is ignored, and none is logged. */
export const CodexNotification = {
  threadClosed: "thread/closed",
  turnStarted: "turn/started",
  turnCompleted: "turn/completed",
  textDelta: "item/agentMessage/delta",
  itemStarted: "item/started",
  itemCompleted: "item/completed",
  modelRerouted: "model/rerouted",
  usageUpdated: "thread/tokenUsage/updated",
  error: "error",
} as const;

/** How Codex says that a turn or an item ended; any other status is a failure. */
export const CodexStatus = { completed: "completed", interrupted: "interrupted" } as const;
