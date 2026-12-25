import { describe, expect, it } from "vitest";

import { codexEnvironment } from "../../../src/drivers/codex-settings.ts";

describe("codexEnvironment", () => {
  it("keeps the environment with the agent's home, without changing the one it was given", () => {
    const environment = { PATH: "/bin", HOME: "/root", LANG: "C.UTF-8" };
    expect(codexEnvironment(environment, "/home/node")).toEqual({
      PATH: "/bin",
      HOME: "/home/node",
      LANG: "C.UTF-8",
    });
    expect(environment.HOME).toBe("/root");
  });

  it.each([
    "CODEX_HOME",
    "CODEX_API_KEY",
    "CODEX_ACCESS_TOKEN",
    "CODEX_REFRESH_TOKEN_URL_OVERRIDE",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY",
    "SHEPOD_CORE_TOKEN",
    "SHEPOD_CLAUDE_OAUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
  ])("does not pass %s on", (name) => {
    expect(codexEnvironment({ [name]: "x" }, "/home/node")).toEqual({ HOME: "/home/node" });
  });

  it.each([
    "HTTPS_PROXY",
    "https_proxy",
    "NO_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
  ])("passes %s on, for a network that needs it", (name) => {
    expect(codexEnvironment({ [name]: "x" }, "/home/node")).toHaveProperty(name, "x");
  });
});
