/** Key of the names of the folded agents in the browser's storage. */
const FOLDED_AGENTS_STORAGE_KEY = "shepod.folded-agents";

/** The agents whose history is hidden, as saved in this storage; empty when it holds no list of names or is blocked. */
export function readFoldedAgents(storage: Pick<Storage, "getItem">): string[] {
  let names: string[] = [];
  try {
    const saved: unknown = JSON.parse(storage.getItem(FOLDED_AGENTS_STORAGE_KEY) ?? "[]");
    if (isListOfNames(saved)) {
      names = saved;
    }
  } catch {
    // A blocked storage or a damaged value: every history is shown.
  }
  return names;
}

/** True when this saved value is a list of names. */
function isListOfNames(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((name) => typeof name === "string");
}

/** Keeps these folded agents for the next visits; a storage that refuses is ignored. */
export function saveFoldedAgents(storage: Pick<Storage, "setItem">, names: string[]): void {
  try {
    storage.setItem(FOLDED_AGENTS_STORAGE_KEY, JSON.stringify(names));
  } catch {
    // Private browsing or a full storage: the choice only lasts until the page is closed.
  }
}

/** The folded agents once this one is folded, or unfolded if it was. */
export function toggleFoldedAgent(folded: string[], name: string): string[] {
  let names: string[];
  if (folded.includes(name)) {
    names = folded.filter((one) => one !== name);
  } else {
    names = [...folded, name];
  }
  return names;
}
