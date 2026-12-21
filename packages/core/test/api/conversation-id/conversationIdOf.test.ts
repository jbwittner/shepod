import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { conversationIdOf } from "../../../src/api/conversation-id.ts";

describe("conversationIdOf", () => {
  it("gives the id in lower case, as the core writes it", () => {
    const id = "7C9E6679-7425-40DE-944B-E07FC1F90AE7";
    expect(conversationIdOf(id)).toBe("7c9e6679-7425-40de-944b-e07fc1f90ae7");
  });

  it("refuses what is not a UUID", () => {
    expect(() => conversationIdOf("not-a-uuid")).toThrow(BadRequestException);
  });
});
