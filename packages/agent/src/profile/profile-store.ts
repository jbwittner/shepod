import { createHash } from "node:crypto";

import {
  type AgentProviderValue,
  type ConfigurationMessage,
  DIGEST_ALGORITHM,
  log,
  type ProfileFile,
  type Subagent,
  unsupportedSetting,
  unsupportedSettingMessage,
} from "@jbwittner/shepod-common";

import type { DriverRules } from "../turns/agent-driver.ts";
import { readProfileFolder, updateProfileFolder } from "./profile-folder.ts";

/** The last configuration received, with all its contents. */
type Installed = Pick<ConfigurationMessage, "id" | "settings" | "soul" | "subagents"> & {
  files: ProfileFile[];
};

/** Writes the sub-agents in the format of a driver. Its errors are logged: they must quote nothing. */
type SubagentWriter = (subagents: readonly Subagent[]) => ProfileFile[];

/**
 * The agent's profile: installed on its disk, where it stays, and kept in memory to put back what a
 * turn changed. The core sends it once, then only what changes.
 */
export class ProfileStore {
  readonly #home: string;
  readonly #writeSubagents: SubagentWriter;
  readonly #provider: AgentProviderValue | undefined;
  /** The contents of the last configuration, or those found on the disk before the first; by digest, in base64. */
  #contents: ReadonlyMap<string, string>;
  #installed: Installed | undefined;

  /**
   * The profile of this home folder, whose files an earlier process may have installed, for the driver
   * of this writer and provider; without a valid provider, which /readyz tells, no setting is refused.
   */
  constructor(
    home: string,
    writeSubagents: SubagentWriter,
    provider: AgentProviderValue | undefined,
  ) {
    this.#home = home;
    this.#writeSubagents = writeSubagents;
    this.#provider = provider;
    this.#contents = new Map(
      readProfileFolder(home).map((content) => [contentDigest(content), content]),
    );
  }

  /** What the agent holds, for its hello: the core does not send these contents again. */
  get digests(): string[] {
    return [...this.#contents.keys()];
  }

  /** The settings and SOUL.md of the last configuration received; undefined before the first. */
  get rules(): DriverRules | undefined {
    let rules: DriverRules | undefined;
    if (this.#installed !== undefined) {
      const { settings, soul, subagents } = this.#installed;
      rules = { settings, soul, subagents };
    }
    return rules;
  }

  /** True when this configuration is the last one received. */
  has(id: string): boolean {
    return this.#installed?.id === id;
  }

  /**
   * Installs a configuration in place of the previous one. Throws, and changes nothing, for a content
   * neither sent nor held, or with a wrong digest; prepare() tells a refusal of the disk or a sub-agent.
   */
  install(message: ConfigurationMessage): void {
    const { id, settings, soul, subagents } = message;
    const contents = new Map<string, string>();
    const files: ProfileFile[] = [];
    for (const { path, isExecutable, digest, content: received } of message.files) {
      const content = received ?? contents.get(digest) ?? this.#contents.get(digest);
      if (content === undefined) {
        throw new Error("the core did not send a content of the profile");
      }
      if (received !== undefined && contentDigest(received) !== digest) {
        // Kept under this digest, it would take the place of the right one in the next configurations.
        throw new Error("a content of the profile is not the one that its digest names");
      }
      contents.set(digest, content);
      files.push({ path, isExecutable, content });
    }
    this.#contents = contents;
    this.#installed = { id, settings, soul, subagents, files };
    try {
      this.prepare();
      log("info", "profile installed", { files: files.length, subagents: subagents.length });
    } catch (error: unknown) {
      log("warn", "the profile was not installed", { reason: String(error) });
    }
  }

  /**
   * The profile's folder for a turn that starts now, its files put back as received; throws when that
   * fails, or when the provider cannot apply a setting of the profile.
   */
  prepare(): string {
    if (this.#installed === undefined) {
      throw new Error("The agent has received no configuration.");
    }
    if (this.#provider !== undefined) {
      const unsupported = unsupportedSetting(this.#provider, this.#installed);
      if (unsupported !== undefined) {
        throw new Error(unsupportedSettingMessage(unsupported));
      }
    }
    const { soul, subagents, files } = this.#installed;
    const allFiles = [...files, ...this.#writeSubagents(subagents)];
    return updateProfileFolder(this.#home, soul, allFiles);
  }
}

/** The digest by which the core and the agent name a content, given in base64 as it travels. */
function contentDigest(content: string): string {
  return createHash(DIGEST_ALGORITHM).update(content).digest("hex");
}
