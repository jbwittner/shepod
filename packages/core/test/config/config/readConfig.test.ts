import { describe, expect, it } from "vitest";

import { readConfig } from "../../../src/config/config.ts";

describe("readConfig", () => {
  it("uses the defaults when nothing is set", () => {
    expect(readConfig({})).toEqual({
      httpAddress: undefined,
      httpPort: 8080,
      agentAddress: undefined,
      agentPort: 8081,
      staticDir: undefined,
      coreTokensFile: undefined,
      configurationRepository: undefined,
    });
  });

  it("reads the addresses, the ports and the front end folder from the environment", () => {
    const env = {
      SHEPOD_HTTP_ADDRESS: "10.0.0.2",
      SHEPOD_AGENT_ADDRESS: "::1",
      SHEPOD_HTTP_PORT: "9080",
      SHEPOD_AGENT_PORT: "9081",
      SHEPOD_STATIC_DIR: "/app/front",
      SHEPOD_CORE_TOKENS_FILE: "/run/shepod/tokens",
    };
    expect(readConfig(env)).toEqual({
      httpAddress: "10.0.0.2",
      httpPort: 9080,
      agentAddress: "::1",
      agentPort: 9081,
      staticDir: "/app/front",
      coreTokensFile: "/run/shepod/tokens",
      configurationRepository: undefined,
    });
  });

  it("reads the configuration repository, whose branch is main by default", () => {
    const url = "https://github.com/me/my-shepod-config.git";
    expect(readConfig({ SHEPOD_CONFIG_REPOSITORY_URL: url })).toMatchObject({
      configurationRepository: { url, branch: "main" },
    });
    expect(
      readConfig({
        SHEPOD_CONFIG_REPOSITORY_URL: url,
        SHEPOD_CONFIG_REPOSITORY_BRANCH: "release/1.0",
      }),
    ).toMatchObject({ configurationRepository: { url, branch: "release/1.0" } });
  });

  it.each([
    "http://github.com/me/config",
    "git@github.com:me/config.git",
    "https://me:SECRET@github.com/me/config",
    "https://SECRET@github.com/me/config",
    "https://github.com/me/config?token=SECRET",
    "https://github.com/me/config#SECRET",
    "SECRET",
  ])("refuses the repository's address %s, without quoting it", (url) => {
    const message =
      "SHEPOD_CONFIG_REPOSITORY_URL must be an https:// address without credentials nor parameters";
    expect(() => readConfig({ SHEPOD_CONFIG_REPOSITORY_URL: url })).toThrow(new Error(message));
  });

  it.each([
    "-main",
    "a..b",
    "a b",
    "a:b",
    "a*",
    "a~1",
    "a^",
    "/a",
    "a/",
    "a//b",
    "a@{1}",
    "a.lock",
  ])("refuses the branch %j", (branch) => {
    const env = {
      SHEPOD_CONFIG_REPOSITORY_URL: "https://github.com/me/config",
      SHEPOD_CONFIG_REPOSITORY_BRANCH: branch,
    };
    expect(() => readConfig(env)).toThrow(
      "SHEPOD_CONFIG_REPOSITORY_BRANCH holds no name of a branch",
    );
  });

  it("refuses a branch without a repository", () => {
    expect(() => readConfig({ SHEPOD_CONFIG_REPOSITORY_BRANCH: "main" })).toThrow(
      "SHEPOD_CONFIG_REPOSITORY_BRANCH needs SHEPOD_CONFIG_REPOSITORY_URL",
    );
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

  it.each(["SHEPOD_HTTP_ADDRESS", "SHEPOD_AGENT_ADDRESS"])(
    "refuses a %s that is not an IP address, such as a name that could lead elsewhere",
    (name) => {
      for (const address of ["core", "10.0.0", "10.0.0.2:8080", "10.0.0.0/24"]) {
        expect(() => readConfig({ [name]: address })).toThrow(`${name} must be an IP address`);
      }
    },
  );

  it("rejects a port that is not a number between 1 and 65535", () => {
    expect(() => readConfig({ SHEPOD_HTTP_PORT: "http" })).toThrow("invalid port: http");
    expect(() => readConfig({ SHEPOD_AGENT_PORT: "70000" })).toThrow("invalid port: 70000");
  });
});
