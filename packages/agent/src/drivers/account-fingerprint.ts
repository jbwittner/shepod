import { createHash } from "node:crypto";

import { type AgentProviderValue, DIGEST_ALGORITHM } from "@jbwittner/shepod-common";

/** What the fingerprints start from, so that no other digest of the same identity equals one. */
const FINGERPRINT_PURPOSE = "shepod-quota-account";

/** What separates the parts: none of them holds it. */
const PART_SEPARATOR = "\0";

/**
 * The fingerprint of a subscription, from what identifies it: a token or an account. Two agents that share
 * it give the same one, by which the core groups their quotas. It must never be logged.
 */
export function accountFingerprint(provider: AgentProviderValue, identity: string): string {
  const parts = [FINGERPRINT_PURPOSE, provider, identity].join(PART_SEPARATOR);
  return createHash(DIGEST_ALGORITHM).update(parts).digest("hex");
}
