import { createHash, timingSafeEqual } from "node:crypto";

import { DIGEST_ALGORITHM } from "@jbwittner/shepod-common";

/** True when the given token is the expected one, compared in constant time whatever their lengths. */
export function isSameToken(given: string, expected: string): boolean {
  // Hashing first gives both sides the same length, so the comparison reveals nothing about it.
  const givenHash = createHash(DIGEST_ALGORITHM).update(given).digest();
  const expectedHash = createHash(DIGEST_ALGORITHM).update(expected).digest();
  return timingSafeEqual(givenHash, expectedHash);
}
