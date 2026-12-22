/** What an entry of a commit is: only files are followed. */
export const TreeFileKind = { file: "file", link: "link", submodule: "submodule" } as const;

/** One entry of a commit, known without reading its content. */
export type TreeFile = {
  /** From the root of the repository, with "/" on every system. */
  path: string;
  kind: (typeof TreeFileKind)[keyof typeof TreeFileKind];
  isExecutable: boolean;
  /** In bytes; 0 for a submodule. */
  size: number;
  /** Git's identifier of the content. */
  objectId: string;
};

/** The files of one commit, read on demand. */
export interface RepositoryTree {
  readonly files: readonly TreeFile[];
  /** The contents of these files, in the same order. */
  read(files: readonly TreeFile[]): Promise<Buffer[]>;
}
