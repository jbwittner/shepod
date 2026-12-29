/** What the pages use of the browser's storage. */
export type BrowserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Stands for a storage that the browser blocks: it holds nothing, and refuses every save. */
const BLOCKED_STORAGE: BrowserStorage = {
  length: 0,
  key: () => null,
  getItem: () => null,
  removeItem: () => undefined,
  setItem: () => {
    throw new Error("The storage of the browser is blocked.");
  },
};

/**
 * The storage that this function reads, such as window.localStorage. A browser that blocks it throws as
 * soon as it is read: the page then gets an empty storage that refuses every save.
 */
export function openStorage(read: () => BrowserStorage): BrowserStorage {
  let storage = BLOCKED_STORAGE;
  try {
    storage = read();
  } catch {
    // Blocked by the browser: the page works, and keeps nothing.
  }
  return storage;
}
