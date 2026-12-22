import { describe, expect, it } from "vitest";

import {
  packConfiguration,
  unpackConfiguration,
} from "../../../src/database/configuration-content.ts";
import { sharingConfiguration } from "../../helpers.ts";

describe("unpackConfiguration", () => {
  it("gives back what was packed", () => {
    const stored: unknown = JSON.parse(JSON.stringify(packConfiguration(sharingConfiguration())));

    expect(unpackConfiguration(stored)).toEqual(sharingConfiguration());
  });

  it("gives nothing for what this core does not understand", () => {
    const packed = packConfiguration(sharingConfiguration());

    expect(unpackConfiguration(null)).toBeUndefined();
    expect(unpackConfiguration({ commit: 1 })).toBeUndefined();
    expect(unpackConfiguration({ ...packed, contents: [] })).toBeUndefined();
    expect(unpackConfiguration({ ...packed, files: [] })).toBeUndefined();
  });
});
