/** Kinds of the lines of a diff. */
export const DiffLineKind = {
  /** Where the next lines are in the file. */
  place: "place",
  same: "same",
  added: "added",
  deleted: "deleted",
  /** What Git says of the file or of the line before. */
  note: "note",
} as const;

/** A line of a diff, with the mark that Git puts first. */
export type DiffLine = { kind: (typeof DiffLineKind)[keyof typeof DiffLineKind]; text: string };

/** What starts the diff of a file: a second one follows when a link became a file. */
const FILE_START = "diff --git ";

/** What starts a part of the diff, after the header of the file. */
const PLACE_START = "@@";

/** The lines of the header that only name the file, or its two versions. */
const NAME_LINE = /^(index |--- |\+\+\+ )/;

/** The kinds of the lines of a part, by the mark that starts them. */
const KIND_OF_MARK: ReadonlyMap<string, DiffLine["kind"]> = new Map([
  ["+", DiffLineKind.added],
  ["-", DiffLineKind.deleted],
  ["\\", DiffLineKind.note],
]);

/** The lines of this diff to show, without those of its header that name the file. */
export function diffLines(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let isInHeader = true;
  for (const text of diff.replace(/\n$/, "").split("\n")) {
    if (text.startsWith(FILE_START)) {
      isInHeader = true;
    } else if (text.startsWith(PLACE_START)) {
      isInHeader = false;
      lines.push({ kind: DiffLineKind.place, text });
    } else if (!isInHeader) {
      const kind = KIND_OF_MARK.get(text.charAt(0)) ?? DiffLineKind.same;
      lines.push({ kind, text });
    } else if (text !== "" && !NAME_LINE.test(text)) {
      lines.push({ kind: DiffLineKind.note, text });
    }
  }
  return lines;
}
