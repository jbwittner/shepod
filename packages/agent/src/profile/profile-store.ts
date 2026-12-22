import { createHash } from "node:crypto";

import {
  type ConfigurationMessage,
  DIGEST_ALGORITHM,
  log,
  type ProfileFile,
} from "@jbwittner/shepod-common";

import type { DriverRules } from "../turns/agent-driver.ts";
import { readProfileFolder, updateProfileFolder } from "./profile-folder.ts";

/** The last configuration received, with all its contents. */
type Installed = Pick<ConfigurationMessage, "id" | "settings" | "soul"> & { files: ProfileFile[] };

/**
 * The agent's profile: installed on its disk, where it stays, and kept in memory to put back what a
 * turn changed. The core sends it once, then only what changes.
 */
export class ProfileStore {
  readonly #home: string;
  /** The contents of the last configuration, or those found on the disk before the first; by digest, in base64. */
  #contents: ReadonlyMap<string, string>;
  #installed: Installed | undefined;

  /** The profile of this home folder, whose files an earlier process may have installed. */
  constructor(home: string) {
    this.#home = home;
    this.#contents = new Map(
      readProfileFolder(home).map((content) => [
        createHash(DIGEST_ALGORITHM).update(content).digest("hex"),
        content,
      ]),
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
      const { settings, soul } = this.#installed;
      rules = { settings, soul };
    }
    return rules;
  }

  /** True when this configuration is the last one received. */
  has(id: string): boolean {
    return this.#installed?.id === id;
  }

  /**
   * Installs a configuration in place of the previous one. Throws, and changes nothing, when the
   * core left out a content that is not held; a refusal of the disk is told by prepare().
   */
  install(message: ConfigurationMessage): void {
    const { id, settings, soul } = message;
    const contents = new Map<string, string>();
    const files: ProfileFile[] = [];
    for (const { path, isExecutable, digest, content: received } of message.files) {
      const content = received ?? contents.get(digest) ?? this.#contents.get(digest);
      if (content === undefined) {
        throw new Error("the core did not send a content of the profile");
      }
      contents.set(digest, content);
      files.push({ path, isExecutable, content });
    }
    this.#contents = contents;
    this.#installed = { id, settings, soul, files };
    try {
      this.prepare();
      log("info", "profile installed", { files: files.length });
    } catch (error: unknown) {
      log("warn", "the profile was not installed", { reason: String(error) });
    }
  }

  /** The profile's folder for a turn that starts now, its files put back as received; throws when that fails. */
  prepare(): string {
    if (this.#installed === undefined) {
      throw new Error("The agent has received no configuration.");
    }
    const { soul, files } = this.#installed;
    return updateProfileFolder(this.#home, soul, files);
  }
}
