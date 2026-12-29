import type { Loss } from "@jbwittner/shepod-common";

import { repositoryName } from "./change-text.ts";

/** What the page says of the work that a deletion would lose. */
export type LossReport = {
  /** The repositories with work that exists nowhere else, or that could not be read. */
  repositories: { name: string; text: string }[];
  /** What is outside of these repositories, or was not looked at. */
  notes: string[];
  /** Said only when nothing was found; undefined when there is something above. */
  nothingFound: string | undefined;
};

/** One repository, as the agent describes it. */
type LossRepository = Loss["repositories"][number];

/** Writes a number the way the page's language does: 1,200. */
const COUNT_FORMAT = new Intl.NumberFormat("en");

/** Says what the deletion of a conversation would lose, and never that it would lose nothing. */
export function describeLoss(loss: Loss): LossReport {
  const repositories: LossReport["repositories"] = [];
  for (const repository of loss.repositories) {
    const text = repositoryText(repository);
    if (text !== "") {
      repositories.push({ name: repositoryName(repository.path), text });
    }
  }
  const notes = notesOf(loss);
  let nothingFound: string | undefined;
  if (repositories.length === 0 && notes.length === 0) {
    nothingFound = `No unsaved work found in ${searchedPlace(loss.repositories.length)}.`;
  }
  return { repositories, notes, nothingFound };
}

/** What this repository would lose; empty when all its work is elsewhere too. */
function repositoryText({ counts }: LossRepository): string {
  const parts: string[] = [];
  if (counts === undefined) {
    parts.push("could not be read");
  } else {
    if (counts.uncommittedFiles > 0) {
      parts.push(`${counted(counts.uncommittedFiles, "file", "files")} not committed`);
    }
    if (counts.unpushedCommits > 0) {
      parts.push(`${counted(counts.unpushedCommits, "commit", "commits")} not pushed`);
    }
    if (counts.stashes > 0) {
      parts.push(counted(counts.stashes, "stash", "stashes"));
    }
  }
  return parts.join(", ");
}

/** What is outside of the repositories described, or was not looked at. */
function notesOf({ looseFiles, omittedRepositories, isSearchCut }: Loss): string[] {
  const notes: string[] = [];
  if (looseFiles > 0) {
    notes.push(`${counted(looseFiles, "file", "files")} outside of any repository.`);
  }
  if (omittedRepositories > 0) {
    const omitted = counted(omittedRepositories, "more repository was", "more repositories were");
    notes.push(`${omitted} not checked.`);
  }
  if (isSearchCut) {
    notes.push("A part of the folder could not be searched: it may hold more.");
  }
  return notes;
}

/** Where the agent looked for unsaved work, when it found this number of repositories. */
function searchedPlace(repositoryCount: number): string {
  let place = "its folder";
  if (repositoryCount > 0) {
    place = counted(repositoryCount, "repository", "repositories");
  }
  return place;
}

/** This number, then the words for one thing or for several. */
function counted(count: number, one: string, several: string): string {
  const words = count === 1 ? one : several;
  return `${COUNT_FORMAT.format(count)} ${words}`;
}
