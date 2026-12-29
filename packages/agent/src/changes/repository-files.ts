/** Between two names in the lists of Git: a name may hold a line break. */
export const NAME_END = "\0";

/** What ends the name of a nested repository in the list of the files that Git does not follow. */
const FOLDER_END = "/";

/** Each byte is one character: a name that is not UTF-8 goes back to Git unchanged. */
export const BYTES = "latin1";

/** Lists the files that Git does not follow, without those that it ignores. */
export const UNFOLLOWED_COMMAND: readonly string[] = [
  "ls-files",
  "-z",
  "--others",
  "--exclude-standard",
];

/** How the files are compared: no program, no search for renames, and never inside a submodule. */
export const DIFF_COMMAND: readonly string[] = [
  "diff",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--ignore-submodules=all",
];

/** The names of a list of Git, each byte as one character; without the nested repositories. */
export function namesOf(output: Buffer): string[] {
  const names = output.toString(BYTES).split(NAME_END);
  return names.filter((name) => name !== "" && !name.endsWith(FOLDER_END));
}
