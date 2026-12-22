import { createHash } from "node:crypto";

import {
  DIGEST_ALGORITHM,
  type SentConfiguration,
  type SentTurnStart,
  type TurnStart,
} from "@jbwittner/shepod-common";

/** The contents that an agent holds, so that a slow connection only carries those that change. */
export class SentContents {
  #digests: ReadonlySet<string>;

  /** The contents that the agent said it holds when it connected. */
  constructor(digests: readonly string[]) {
    this.#digests = new Set(digests);
  }

  /**
   * The turn to send, without the contents that the agent holds. It must then be sent: the agent
   * keeps the contents of the last configuration it received, and so does this object.
   */
  reduce(turn: TurnStart): SentTurnStart {
    const { configuration, ...message } = turn;
    const reduced: SentTurnStart = message;
    if (configuration !== undefined) {
      const known = new Set(this.#digests);
      const digests = new Set<string>();
      const files = configuration.files.map(({ path, isExecutable, content }) => {
        const digest = createHash(DIGEST_ALGORITHM).update(content).digest("hex");
        const file: SentConfiguration["files"][number] = { path, isExecutable, digest };
        if (!known.has(digest)) {
          file.content = content;
        }
        known.add(digest);
        digests.add(digest);
        return file;
      });
      this.#digests = digests;
      reduced.configuration = { ...configuration, files };
    }
    return reduced;
  }
}
