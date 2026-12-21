import { describe, expect, it } from "vitest";

import { readConfig } from "../../../src/config/config.ts";

describe("readConfig", () => {
  it("uses the defaults when only the agent name is set", () => {
    expect(readConfig({ SHEPOD_AGENT_NAME: "demo" })).toEqual({
      agent: "demo",
      coreUrl: "ws://localhost:8081",
      httpPort: 8082,
    });
  });

  it("reads the core address and the port from the environment", () => {
    const env = {
      SHEPOD_AGENT_NAME: "demo",
      SHEPOD_CORE_URL: "ws://core:8081",
      SHEPOD_HTTP_PORT: "9082",
    };
    expect(readConfig(env)).toEqual({
      agent: "demo",
      coreUrl: "ws://core:8081",
      httpPort: 9082,
    });
  });

  it("keeps the core token out of the configuration", () => {
    expect(readConfig({ SHEPOD_AGENT_NAME: "demo", SHEPOD_CORE_TOKEN: "abc" })).not.toHaveProperty(
      "coreToken",
    );
    expect(
      JSON.stringify(readConfig({ SHEPOD_AGENT_NAME: "demo", SHEPOD_CORE_TOKEN: "abc" })),
    ).not.toContain("abc");
  });

  it("treats empty values as not set", () => {
    const env = { SHEPOD_AGENT_NAME: "demo", SHEPOD_CORE_URL: "", SHEPOD_HTTP_PORT: "" };
    expect(readConfig(env)).toMatchObject({ coreUrl: "ws://localhost:8081", httpPort: 8082 });
  });

  it("rejects a missing or invalid agent name", () => {
    expect(() => readConfig({})).toThrow("SHEPOD_AGENT_NAME");
    expect(() => readConfig({ SHEPOD_AGENT_NAME: "Demo_1" })).toThrow("SHEPOD_AGENT_NAME");
  });

  it("rejects a port that is not a number between 1 and 65535", () => {
    const env = { SHEPOD_AGENT_NAME: "demo", SHEPOD_HTTP_PORT: "70000" };
    expect(() => readConfig(env)).toThrow("invalid SHEPOD_HTTP_PORT: 70000");
  });
});
