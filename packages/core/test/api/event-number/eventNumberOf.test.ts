import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { eventNumberOf } from "../../../src/api/event-number.ts";

describe("eventNumberOf", () => {
  it.each([
    ["1", 1],
    ["2147483647", 2_147_483_647],
  ])("reads %s", (value, number) => {
    expect(eventNumberOf(value)).toBe(number);
  });

  it.each(["", "0", "01", "-1", "1.5", "1e3", " 1", "a", "2147483648"])("refuses %j", (value) => {
    expect(() => eventNumberOf(value)).toThrow(BadRequestException);
  });
});
