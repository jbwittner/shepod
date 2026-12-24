import { describe, expect, it } from "vitest";

import { profileJsonSchema } from "../../../src/configuration/json-schemas.ts";
import { OUTDATED_SCHEMA_MESSAGE, readCommittedSchema } from "../../helpers.ts";

describe("profileJsonSchema", () => {
  it("equals the committed schema of profile.yaml", () => {
    const schema: unknown = JSON.parse(JSON.stringify(profileJsonSchema()));

    expect(schema, OUTDATED_SCHEMA_MESSAGE).toEqual(readCommittedSchema("profile.v2.schema.json"));
  });

  it("lists the five values of effort", () => {
    expect(profileJsonSchema()).toMatchObject({
      properties: { effort: { enum: ["low", "medium", "high", "xhigh", "max"] } },
    });
  });

  it("requires the effort, and not the permissions, which have a default", () => {
    expect(profileJsonSchema()).toMatchObject({
      required: ["effort"],
      properties: { permissions: { default: "all" } },
    });
  });

  it("refuses an unknown setting", () => {
    expect(profileJsonSchema()).toMatchObject({ additionalProperties: false });
  });
});
