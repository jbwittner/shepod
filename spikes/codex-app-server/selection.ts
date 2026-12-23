/** The checks to run, those that were only added for the others, and whether some are left out. */
export type Selection = { names: string[]; added: string[]; isPartial: boolean };

/**
 * Chooses the checks named in a list separated by commas, and those they need, in the order of
 * `checks`, which gives for each one the checks it needs. An empty list takes them all; an unknown name throws.
 */
export function selectChecks(
  requested: string | undefined,
  checks: Record<string, string[]>,
): Selection {
  const knownNames = Object.keys(checks);
  const requestedNames = (requested ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const unknownName = requestedNames.find((name) => !knownNames.includes(name));
  if (unknownName !== undefined) {
    throw new Error(`Unknown check: "${unknownName}". Known checks: ${knownNames.join(", ")}.`);
  }
  const isPartial = requestedNames.length > 0;
  const chosenNames = new Set(requestedNames);
  // A set also goes through what is added to it on the way.
  for (const name of chosenNames) {
    for (const neededName of checks[name] ?? []) {
      chosenNames.add(neededName);
    }
  }
  return {
    names: knownNames.filter((name) => !isPartial || chosenNames.has(name)),
    added: knownNames.filter((name) => chosenNames.has(name) && !requestedNames.includes(name)),
    isPartial,
  };
}
