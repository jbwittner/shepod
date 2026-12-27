/** Version of the contract between the core and the agents. */
export const PROTOCOL_VERSION = 8;

/**
 * First version whose agents take turns and configurations: an older one does not number
 * the events of its turns, which could not go on after a cut.
 */
export const TURNS_PROTOCOL_VERSION = 6;

/** First version whose events may hold the details of a command: an older core refuses them. */
export const COMMAND_DETAILS_PROTOCOL_VERSION = 7;

/** First version whose profiles have no `permissions`: an older agent requires them. */
export const NO_PERMISSIONS_PROTOCOL_VERSION = 8;

/** True when the core accepts this contract version: the current one or the previous one. */
export function isSupportedProtocolVersion(version: number): boolean {
  const isCurrent = version === PROTOCOL_VERSION;
  const isPrevious = version === PROTOCOL_VERSION - 1;
  return isCurrent || isPrevious;
}
