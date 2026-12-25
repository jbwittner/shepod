import { describe, expect, it } from "vitest";

import { readConfig } from "../../../src/config/config.ts";

describe("readConfig", () => {
  it("uses the defaults when only the agent name is set", () => {
    expect(readConfig({ SHEPOD_AGENT_NAME: "demo" })).toEqual({
      agent: "demo",
      coreUrl: "ws://localhost:8081",
      httpPort: 8082,
      questionTimeout: 300,
      provider: undefined,
      model: undefined,
      codexHome: undefined,
      claudeConfigDir: undefined,
    });
  });

  it("reads the core address, the port, the time of a question, the provider, the model and the folder of Codex", () => {
    const env = {
      SHEPOD_AGENT_NAME: "demo",
      SHEPOD_CORE_URL: "ws://core:8081",
      SHEPOD_HTTP_PORT: "9082",
      SHEPOD_QUESTION_TIMEOUT: "60",
      SHEPOD_PROVIDER: "claude-code",
      SHEPOD_MODEL: "claude-opus-5-6",
      CODEX_HOME: "/data/codex",
      CLAUDE_CONFIG_DIR: "/data/claude",
    };
    expect(readConfig(env)).toEqual({
      agent: "demo",
      coreUrl: "ws://core:8081",
      httpPort: 9082,
      questionTimeout: 60,
      provider: "claude-code",
      model: "claude-opus-5-6",
      codexHome: "/data/codex",
      claudeConfigDir: "/data/claude",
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
    const env = {
      SHEPOD_AGENT_NAME: "demo",
      SHEPOD_CORE_URL: "",
      SHEPOD_HTTP_PORT: "",
      CODEX_HOME: "",
    };
    expect(readConfig(env)).toMatchObject({
      coreUrl: "ws://localhost:8081",
      httpPort: 8082,
      codexHome: undefined,
      claudeConfigDir: undefined,
    });
  });

  it("rejects a missing or invalid agent name", () => {
    expect(() => readConfig({})).toThrow("SHEPOD_AGENT_NAME");
    expect(() => readConfig({ SHEPOD_AGENT_NAME: "Demo_1" })).toThrow("SHEPOD_AGENT_NAME");
  });

  it("rejects a port that is not a number between 1 and 65535", () => {
    const env = { SHEPOD_AGENT_NAME: "demo", SHEPOD_HTTP_PORT: "70000" };
    expect(() => readConfig(env)).toThrow("invalid SHEPOD_HTTP_PORT: 70000");
  });

  it("does not throw on a wrong address of the core, which the agent reports as missing", () => {
    const env = { SHEPOD_AGENT_NAME: "demo", SHEPOD_CORE_URL: "core:8081" };
    expect(readConfig(env).coreUrl).toBeUndefined();
  });

  it("does not throw on a wrong time of a question, which the agent reports as missing", () => {
    const env = { SHEPOD_AGENT_NAME: "demo", SHEPOD_QUESTION_TIMEOUT: "5m" };
    expect(readConfig(env).questionTimeout).toBeUndefined();
  });

  it("does not throw on a wrong provider or model, which the agent reports as missing", () => {
    const env = { SHEPOD_AGENT_NAME: "demo", SHEPOD_PROVIDER: "claude", SHEPOD_MODEL: "--opus" };
    expect(readConfig(env)).toMatchObject({ provider: undefined, model: undefined });
  });

  it("checks the model against the provider", () => {
    const env = {
      SHEPOD_AGENT_NAME: "demo",
      SHEPOD_PROVIDER: "claude-code",
      SHEPOD_MODEL: "gpt-5.5",
    };
    expect(readConfig(env)).toMatchObject({ provider: "claude-code", model: undefined });
  });
});
