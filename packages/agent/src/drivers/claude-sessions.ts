import { readdir } from "node:fs/promises";
import { join } from "node:path";

import type * as ClaudeSdk from "@anthropic-ai/claude-agent-sdk";

import { removeFolder } from "../deletion/remove-folder.ts";

/** Where Claude Code keeps one folder for each folder that it ran in, named after its path. */
const PROJECTS_FOLDER = "projects";

/** Where Claude Code keeps, in a folder named after the session, other things of a session. */
const SESSION_FOLDERS = ["session-env", "file-history"];

/** The system's code when a folder does not exist. */
const NO_FOLDER_CODE = "ENOENT";

/** The functions of the SDK that find and delete a session. */
export type ClaudeSessionsSdk = Pick<typeof ClaudeSdk, "getSessionInfo" | "deleteSession">;

/** The sessions of Claude Code, which have the ids of their conversations. */
export class ClaudeSessions {
  readonly #sdk: ClaudeSessionsSdk;
  readonly #configFolder: string;

  /** The sessions that Claude Code keeps in this folder, where the SDK looks for them too. */
  constructor(sdk: ClaudeSessionsSdk, configFolder: string) {
    this.#sdk = sdk;
    this.#configFolder = configFolder;
  }

  /** Deletes the session of this conversation, which ran in this folder; rejects when something stays. */
  async deleteSession(conversationId: string, folder: string): Promise<void> {
    const session = await this.#sdk.getSessionInfo(conversationId, { dir: folder });
    if (session !== undefined) {
      await this.#sdk.deleteSession(conversationId, { dir: folder });
    }
    // The SDK leaves the memory of the project, and what ran in a folder inside this one.
    const projects = join(this.#configFolder, PROJECTS_FOLDER);
    for (const name of await namesIn(projects)) {
      // The id is unique: only this conversation has it in its path.
      if (name.includes(conversationId)) {
        await removeFolder(join(projects, name));
      }
    }
    for (const sessionFolder of SESSION_FOLDERS) {
      await removeFolder(join(this.#configFolder, sessionFolder, conversationId));
    }
  }
}

/** The names of what this folder holds; none when it does not exist. */
async function namesIn(folder: string): Promise<string[]> {
  let names: string[] = [];
  try {
    names = await readdir(folder);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== NO_FOLDER_CODE) {
      throw error;
    }
  }
  return names;
}
