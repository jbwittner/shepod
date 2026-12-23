import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { holdsSecret } from "./check.ts";
import { redact } from "./redact.ts";

/** Where the container writes: `results/` and `transcripts/` are in it. */
export const OUTPUT_FOLDER: string = "/out";

/** The folder of the verdicts, one file per scenario. */
const RESULTS_FOLDER = "results";

/** What replaces a detail that redact() could not clean. */
const REFUSED_DETAIL = "refused: may hold a secret";

/** What a check found; `absent` when what it waits for never came, which is never a success. */
export type Verdict = "ok" | "ko" | "absent" | "note";

/** One line of a scenario's results. */
type Check = { name: string; verdict: Verdict; detail: unknown };

/** The verdicts of one scenario. */
export class Checks {
  private readonly scenario: string;
  private readonly folder: string;
  private readonly checks: Check[] = [];

  /** Starts without any verdict; `folder` is the one that holds `results/`. */
  constructor(scenario: string, folder: string = OUTPUT_FOLDER) {
    this.scenario = scenario;
    this.folder = folder;
  }

  /** Adds a check that is `ok` or `ko`. */
  ok(name: string, isTrue: boolean, detail?: unknown): void {
    const verdict = isTrue ? "ok" : "ko";
    this.checks.push({ name, verdict, detail });
  }

  /** Adds a check that could not be judged: what it waits for never came. */
  absent(name: string, detail?: unknown): void {
    this.checks.push({ name, verdict: "absent", detail });
  }

  /** Adds something seen, without judging it. */
  note(name: string, detail: unknown): void {
    this.checks.push({ name, verdict: "note", detail });
  }

  /**
   * Writes the redacted checks to `results/<scenario>.json`; a detail that may still hold a secret is
   * refused alone. False when one is refused or `ko`; throws, quoting nothing, when nothing is written.
   */
  save(): boolean {
    const file = join(RESULTS_FOLDER, `${this.scenario}.json`);
    let isSuccess = true;
    const written = this.checks.map((check) => {
      let writtenCheck = redact(check);
      const isRefused = holdsSecret(JSON.stringify(writtenCheck));
      if (isRefused) {
        writtenCheck = { ...check, detail: REFUSED_DETAIL };
      }
      isSuccess = isSuccess && !isRefused && check.verdict !== "ko";
      return writtenCheck;
    });
    const text = `${JSON.stringify(written, null, 2)}\n`;
    if (holdsSecret(text)) {
      throw new Error(`${file} may hold a secret: not written`);
    }
    mkdirSync(join(this.folder, RESULTS_FOLDER), { recursive: true });
    writeFileSync(join(this.folder, file), text);
    return isSuccess;
  }
}
