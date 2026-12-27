import { join } from "node:path";

/** Folder of the agent's home that holds one folder per conversation. */
const SESSIONS_FOLDER = "sessions";

/** The folder where the turns of this conversation run, whether it exists yet or not. */
export function conversationFolder(home: string, conversationId: string): string {
  return join(home, SESSIONS_FOLDER, conversationId);
}
