/** Version of the contract between the core and the agents. */
export const PROTOCOL_VERSION = 13;

/**
 * First version whose agents take turns and configurations: an older one does not number
 * the events of its turns, which could not go on after a cut.
 */
export const TURNS_PROTOCOL_VERSION = 6;

/** First version whose events may hold the details of a command: an older core refuses them. */
export const COMMAND_DETAILS_PROTOCOL_VERSION = 7;

/** First version whose agents say what changed in a folder: an older one ignores the request. */
export const CHANGES_PROTOCOL_VERSION = 9;

/** First version whose agents receive the files of a message: an older one ignores such a turn. */
export const ATTACHMENTS_PROTOCOL_VERSION = 12;

/** First version whose agents delete a conversation, and say before what it would lose. */
export const DELETION_PROTOCOL_VERSION = 13;

/** True when the core accepts this contract version: the current one or the previous one. */
export function isSupportedProtocolVersion(version: number): boolean {
  const isCurrent = version === PROTOCOL_VERSION;
  const isPrevious = version === PROTOCOL_VERSION - 1;
  return isCurrent || isPrevious;
}
