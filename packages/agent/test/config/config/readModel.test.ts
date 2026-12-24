import { describe, expect, it } from "vitest";

import { readModel } from "../../../src/config/config.ts";

describe("readModel", () => {
  it.each(["claude-opus-5-6", "claude-sonnet-5-6[1m]"])(
    "reads %s, the full name of a model of the provider",
    (model) => {
      expect(readModel({ SHEPOD_MODEL: model }, "claude-code")).toBe(model);
    },
  );

  it("is undefined when not set or empty", () => {
    expect(readModel({}, "claude-code")).toBeUndefined();
    expect(readModel({ SHEPOD_MODEL: "" }, "claude-code")).toBeUndefined();
    expect(readModel({}, undefined)).toBeUndefined();
  });

  it.each(["opus", "gpt-5.5", "claude-opus-latest"])(
    "refuses %s, which is not the full name of a model of the provider",
    (model) => {
      expect(readModel({ SHEPOD_MODEL: model }, "claude-code")).toBeUndefined();
    },
  );

  it("refuses a name too long for the contract, which would prevent the agent from starting", () => {
    const model = `claude-opus-${"5".repeat(200)}`;
    expect(readModel({ SHEPOD_MODEL: model }, "claude-code")).toBeUndefined();
  });

  it("keeps any name of the right form without a provider, to report the provider only", () => {
    expect(readModel({ SHEPOD_MODEL: "gpt-5.5" }, undefined)).toBe("gpt-5.5");
    expect(readModel({ SHEPOD_MODEL: "--model" }, undefined)).toBeUndefined();
  });
});
