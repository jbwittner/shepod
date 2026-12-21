import { describe, expect, it } from "vitest";

import { readConfig } from "../../../src/config/config.ts";

describe("readConfig", () => {
  it("uses the defaults when nothing is set", () => {
    expect(readConfig({})).toEqual({
      httpPort: 8080,
      agentPort: 8081,
      staticDir: undefined,
    });
  });

  it("reads the ports and the front end folder from the environment", () => {
    const env = {
      SHEPOD_HTTP_PORT: "9080",
      SHEPOD_AGENT_PORT: "9081",
      SHEPOD_STATIC_DIR: "/app/front",
    };
    expect(readConfig(env)).toEqual({
      httpPort: 9080,
      agentPort: 9081,
      staticDir: "/app/front",
    });
  });

  it("keeps the secrets out of the configuration", () => {
    const env = {
      SHEPOD_DATABASE_URL: "postgres://u:secret@h/d",
      SHEPOD_CORE_TOKENS: "demo=secret",
    };
    expect(JSON.stringify(readConfig(env))).not.toContain("secret");
  });

  it("treats empty values as not set", () => {
    const env = { SHEPOD_HTTP_PORT: "", SHEPOD_STATIC_DIR: "" };
    expect(readConfig(env)).toMatchObject({ httpPort: 8080, staticDir: undefined });
  });

  it("rejects a port that is not a number between 1 and 65535", () => {
    expect(() => readConfig({ SHEPOD_HTTP_PORT: "http" })).toThrow("invalid port: http");
    expect(() => readConfig({ SHEPOD_AGENT_PORT: "70000" })).toThrow("invalid port: 70000");
  });
});
