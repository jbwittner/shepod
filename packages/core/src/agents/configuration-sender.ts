import { createHash } from "node:crypto";

import {
  type ConfigurationMessage,
  DIGEST_ALGORITHM,
  MessageType,
  NO_PERMISSIONS_PROTOCOL_VERSION,
  type TurnConfiguration,
} from "@jbwittner/shepod-common";

/** What a former agent must read in its settings: it could do everything, or only read. */
const FORMER_PERMISSIONS = { permissions: "all" };

/** The identifier of a configuration, and what to send first: nothing when the agent has it already. */
export type PreparedConfiguration = { id: string; message: ConfigurationMessage | undefined };

/** What one connection has sent of the agent's configuration, so that it only carries what changes. */
export class ConfigurationSender {
  /** The contents that the agent holds: those of the last configuration it received. */
  #digests: ReadonlySet<string>;
  #lastId: string | undefined;
  readonly #protocolVersion: number;

  /** A sender for an agent that said, when it connected, its contract version and the contents it holds. */
  constructor(digests: readonly string[], protocolVersion: number) {
    this.#digests = new Set(digests);
    this.#protocolVersion = protocolVersion;
  }

  /** Prepares this configuration for the agent. The message must then be sent: it counts as received. */
  prepare(configuration: TurnConfiguration): PreparedConfiguration {
    const { soul, subagents } = configuration;
    let { settings } = configuration;
    if (this.#protocolVersion < NO_PERMISSIONS_PROTOCOL_VERSION) {
      const formerSettings = { ...settings, ...FORMER_PERMISSIONS };
      settings = formerSettings;
    }
    const known = new Set(this.#digests);
    const digests = new Set<string>();
    const files = configuration.files.map(({ path, isExecutable, content }) => {
      const digest = digestOf(content);
      const file: ConfigurationMessage["files"][number] = { path, isExecutable, digest };
      if (!known.has(digest)) {
        file.content = content;
      }
      known.add(digest);
      digests.add(digest);
      return file;
    });
    // Without the commit, which changes for every agent when one profile does.
    const names = files.map(({ path, isExecutable, digest }) => [path, isExecutable, digest]);
    const id = digestOf(JSON.stringify([settings, soul ?? null, subagents, names]));
    let message: ConfigurationMessage | undefined;
    if (id !== this.#lastId) {
      message = { type: MessageType.configuration, id, settings, subagents, files };
      if (soul !== undefined) {
        message.soul = soul;
      }
      this.#lastId = id;
      this.#digests = digests;
    }
    return { id, message };
  }
}

/** The digest of this text, as the contract writes it. */
function digestOf(text: string): string {
  return createHash(DIGEST_ALGORITHM).update(text).digest("hex");
}
