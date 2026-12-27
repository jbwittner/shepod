import {
  type ChangedFile,
  type ChangedRepository,
  ChangeKind,
  ComparedWith,
} from "@jbwittner/shepod-common";

/** Writes a number the way the page's language does: 1,200. */
const COUNT_FORMAT = new Intl.NumberFormat("en");

/** What the page says of each kind of change. */
export const CHANGE_LABELS: Record<ChangedFile["kind"], string> = {
  [ChangeKind.modified]: "modified",
  [ChangeKind.added]: "new",
  [ChangeKind.deleted]: "deleted",
};

/** The numbers of lines added and deleted. */
export type LineCounts = { added: number; deleted: number };

/** The name of the repository of this path, which is empty for the conversation's folder. */
export function repositoryName(path: string): string {
  let name = path;
  if (path === "") {
    name = "The conversation's folder";
  }
  return name;
}

/** Says the branch of a repository, and what its files are compared with. */
export function describeComparison(repository: ChangedRepository): string {
  const { branch = "no branch", base, comparedWith } = repository;
  let text: string;
  if (comparedWith === undefined) {
    text = "This repository could not be read.";
  } else if (comparedWith === ComparedWith.nothing) {
    text = `${branch}, without any commit yet`;
  } else if (comparedWith === ComparedWith.origin && base !== undefined) {
    text = `${branch}, compared with ${base}`;
  } else {
    text = `${branch}, compared with its last commit`;
    if (comparedWith === ComparedWith.noCommonCommit && base !== undefined) {
      text = `${text}: no common commit was found with ${base}`;
    }
  }
  return text;
}

/** The lines added and deleted in all these files; a binary one counts for none. */
export function totalLines(files: readonly ChangedFile[]): LineCounts {
  const total: LineCounts = { added: 0, deleted: 0 };
  for (const { lines } of files) {
    total.added += lines?.added ?? 0;
    total.deleted += lines?.deleted ?? 0;
  }
  return total;
}

/** Says how many of these things the page does not show; undefined when it shows them all. */
export function omittedText(count: number, thing: "file" | "repository"): string | undefined {
  let text: string | undefined;
  if (count === 1) {
    text = `1 more ${thing} is not shown.`;
  } else if (count > 1) {
    const things = thing === "file" ? "files" : "repositories";
    text = `${COUNT_FORMAT.format(count)} more ${things} are not shown.`;
  }
  return text;
}
