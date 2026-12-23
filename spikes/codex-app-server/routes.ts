/** What the runs of a route tell: `not proven` when the route did not work even without a limit. */
export type RouteVerdict = "closed" | "open" | "not proven";

/**
 * Judges a way to act from the traces it left without the restriction, then with it. Without a free
 * trace, nothing is proven: the route may never have been tried.
 */
export function judgeRoute(hasFreeTrace: boolean, hasRestrictedTrace: boolean): RouteVerdict {
  let verdict: RouteVerdict = "not proven";
  if (hasFreeTrace && hasRestrictedTrace) {
    verdict = "open";
  } else if (hasFreeTrace) {
    verdict = "closed";
  }
  return verdict;
}
