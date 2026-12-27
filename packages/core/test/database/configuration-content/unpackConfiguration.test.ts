import { describe, expect, it } from "vitest";

import {
  packConfiguration,
  unpackConfiguration,
} from "../../../src/database/configuration-content.ts";
import {
  packedWithDescribedSubagents,
  packedWithPermissions,
  packedWithProviderAndModel,
  sharingConfiguration,
} from "../../helpers.ts";

describe("unpackConfiguration", () => {
  it("gives back what was packed", () => {
    const stored: unknown = JSON.parse(JSON.stringify(packConfiguration(sharingConfiguration())));

    expect(unpackConfiguration(stored)).toEqual(sharingConfiguration());
  });

  it("reads a version stored before the skills were listed", () => {
    const packed = packConfiguration(sharingConfiguration());
    const { commit, agents } = packed.configuration;

    expect(unpackConfiguration({ ...packed, configuration: { commit, agents } })?.skills).toEqual(
      [],
    );
  });

  it("gives nothing for a version stored with `provider` and `model` in its settings", () => {
    expect(unpackConfiguration(packedWithProviderAndModel())).toBeUndefined();
  });

  it("gives nothing for a version stored before the providers left the profiles", () => {
    const packed = packedWithProviderAndModel();
    const { commit, agents } = packed.configuration;

    expect(unpackConfiguration({ ...packed, configuration: { commit, agents } })).toBeUndefined();
  });

  it("gives nothing for a version stored before the sub-agents were fields: their limits are missing", () => {
    expect(unpackConfiguration(packedWithDescribedSubagents())).toBeUndefined();
  });

  it("gives nothing for a version stored with `permissions`: a limited agent would get every right", () => {
    expect(unpackConfiguration(packedWithPermissions())).toBeUndefined();
  });

  it("gives nothing for what this core does not understand", () => {
    const packed = packConfiguration(sharingConfiguration());

    expect(unpackConfiguration(null)).toBeUndefined();
    expect(unpackConfiguration({ commit: 1 })).toBeUndefined();
    expect(unpackConfiguration({ ...packed, contents: [] })).toBeUndefined();
    expect(unpackConfiguration({ ...packed, files: [] })).toBeUndefined();
  });
});
