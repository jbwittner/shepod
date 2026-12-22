import type { ProfileFile, SentTurnStart, TurnStart } from "@jbwittner/shepod-common";

/** The contents of the last configuration received, in memory: a turn may change its files on the disk. */
export class KnownContents {
  /** By digest, in base64. */
  #contents: ReadonlyMap<string, string> = new Map();

  /** What the hello tells the core, which does not send these contents again. */
  get digests(): string[] {
    return [...this.#contents.keys()];
  }

  /** The turn with every content of its files; throws when the core left out one that is not held. */
  complete(turn: SentTurnStart): TurnStart {
    const { configuration, ...message } = turn;
    const complete: TurnStart = message;
    if (configuration !== undefined) {
      const contents = new Map<string, string>();
      const files: ProfileFile[] = [];
      for (const { path, isExecutable, digest, content: received } of configuration.files) {
        const content = received ?? contents.get(digest) ?? this.#contents.get(digest);
        if (content === undefined) {
          throw new Error("the core did not send a content of the profile");
        }
        contents.set(digest, content);
        files.push({ path, isExecutable, content });
      }
      this.#contents = contents;
      complete.configuration = { ...configuration, files };
    }
    return complete;
  }
}
