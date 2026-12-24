import { describe, expect, it } from "vitest";

import { rootFileJsonSchema } from "../../../src/configuration/json-schemas.ts";
import { OUTDATED_SCHEMA_MESSAGE, readCommittedSchema } from "../../helpers.ts";

describe("rootFileJsonSchema", () => {
  it("equals the committed schema of shepod.yaml", () => {
    const schema: unknown = JSON.parse(JSON.stringify(rootFileJsonSchema()));

    expect(schema, OUTDATED_SCHEMA_MESSAGE).toEqual(readCommittedSchema("shepod.v2.schema.json"));
  });

  it("allows only version 2", () => {
    expect(rootFileJsonSchema()).toMatchObject({ properties: { version: { const: 2 } } });
  });

  it("requires the profile of an agent, not its skills", () => {
    expect(rootFileJsonSchema()).toMatchObject({
      properties: {
        agents: {
          additionalProperties: {
            properties: { profile: { type: "string" }, skills: { type: "array" } },
            required: ["profile"],
          },
        },
      },
    });
  });

  it("refuses an unknown setting, at the root and in an agent", () => {
    expect(rootFileJsonSchema()).toMatchObject({
      additionalProperties: false,
      properties: { agents: { additionalProperties: { additionalProperties: false } } },
    });
  });
});
