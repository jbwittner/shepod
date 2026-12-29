import { describe, expect, it } from "vitest";

import {
  ATTACHMENT_NAME_MAX_LENGTH,
  ATTACHMENT_SIZE_MAX,
  AttachmentSchema,
  type TurnAttachment,
  TurnAttachmentSchema,
} from "../../../src/index.ts";

const image: TurnAttachment = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  name: "pasted-1.png",
  mediaType: "image/png",
  size: 421_888,
  width: 1200,
  height: 800,
  digest: "a".repeat(64),
};

/** Tells whether the schema accepts the valid file with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return TurnAttachmentSchema.safeParse({ ...image, ...changes }).success;
}

describe("TurnAttachmentSchema", () => {
  it("accepts an image, and a file without dimensions", () => {
    expect(TurnAttachmentSchema.parse(image)).toEqual(image);
    const { id, digest } = image;
    const file = { id, digest, name: "a.log", mediaType: "application/octet-stream", size: 0 };
    expect(TurnAttachmentSchema.parse(file)).toEqual(file);
  });

  it("bounds the size and the name", () => {
    expect(ATTACHMENT_SIZE_MAX).toBe(10 * 1024 * 1024);
    expect(isAccepted({ size: ATTACHMENT_SIZE_MAX })).toBe(true);
    expect(isAccepted({ size: ATTACHMENT_SIZE_MAX + 1 })).toBe(false);
    expect(isAccepted({ name: "a".repeat(ATTACHMENT_NAME_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ name: "a".repeat(ATTACHMENT_NAME_MAX_LENGTH + 1) })).toBe(false);
    expect(isAccepted({ name: "" })).toBe(false);
  });

  it("rejects an id that is not a UUID, since it becomes a folder name", () => {
    expect(isAccepted({ id: ".." })).toBe(false);
  });

  it("rejects a type that the core does not tell, and a wrong digest", () => {
    expect(isAccepted({ mediaType: "image/svg+xml" })).toBe(false);
    expect(isAccepted({ digest: "a" })).toBe(false);
  });

  it("keeps the digest for the agent: the front end's description refuses it", () => {
    expect(AttachmentSchema.safeParse(image).success).toBe(false);
  });
});
