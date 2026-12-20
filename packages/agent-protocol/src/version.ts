/** Version of the contract between the core and the agents. */
export const PROTOCOL_VERSION = 1;

/** The core accepts the current contract version and the previous one. */
export function isSupportedProtocolVersion(version: number): boolean {
  return version === PROTOCOL_VERSION || version === PROTOCOL_VERSION - 1;
}
