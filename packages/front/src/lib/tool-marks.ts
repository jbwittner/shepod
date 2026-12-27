import { ToolState, type ToolStateValue } from "./conversation-view.ts";

/** How each state of a tool shows: a mark for the eye, a word for a screen reader. */
export const TOOL_MARKS: Record<ToolStateValue, { mark: string; word: string; color: string }> = {
  [ToolState.running]: { mark: "…", word: "running", color: "text-warning" },
  [ToolState.done]: { mark: "✓", word: "done", color: "text-online" },
  [ToolState.failed]: { mark: "✗", word: "failed", color: "text-danger" },
};
