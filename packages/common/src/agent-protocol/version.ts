/** Version of the contract between the core and the agents. */
export const PROTOCOL_VERSION = 6;

/**
 * First version whose agents take turns and configurations: an older one does not number
 * the events of its turns, which could not go on after a cut.
 */
export const TURNS_PROTOCOL_VERSION = 6;

/** True when the core accepts this contract version: the current one or the previous one. */
export function isSupportedProtocolVersion(version: number): boolean {
  const isCurrent = version === PROTOCOL_VERSION;
  const isPrevious = version === PROTOCOL_VERSION - 1;
  return isCurrent || isPrevious;
}
