/** Version of the contract between the core and the agents. */
export const PROTOCOL_VERSION = 3;

/** First version whose agents run turns: the core gives none to an older one. */
export const TURNS_PROTOCOL_VERSION = 2;

/** First version whose agents apply a profile: an older one would ignore its restrictions. */
export const PROFILES_PROTOCOL_VERSION = 3;

/** True when the core accepts this contract version: the current one or the previous one. */
export function isSupportedProtocolVersion(version: number): boolean {
  const isCurrent = version === PROTOCOL_VERSION;
  const isPrevious = version === PROTOCOL_VERSION - 1;
  return isCurrent || isPrevious;
}
