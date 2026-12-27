import { describe, expect, it } from "vitest";

import { codexArguments } from "../../../src/drivers/codex-settings.ts";

/** The arguments of every start, as Codex gets them. */
const FORCED = [
  "app-server",
  ...["-c", 'cli_auth_credentials_store="file"'],
  ...["-c", 'forced_login_method="chatgpt"'],
  ...["-c", 'model_provider="openai"'],
  ...["-c", 'chatgpt_base_url="https://chatgpt.com/backend-api"'],
  ...["-c", 'openai_base_url="https://chatgpt.com/backend-api/codex"'],
  ...["-c", "notify=[]"],
  ...["-c", "agents.enabled=false"],
  ...["-c", "features.goals=false"],
  ...["-c", "features.apps=false"],
  ...["-c", "features.plugins=false"],
  ...["-c", "features.image_generation=false"],
  ...["-c", "features.skill_mcp_dependency_install=false"],
  ...["-c", "skills.bundled.enabled=false"],
  ...["-c", "features.omit_skill_descriptions=false"],
  ...["-c", "thread_unload_delay_secs=0"],
];

describe("codexArguments", () => {
  it("starts app-server with every forced setting, and no other", () => {
    expect(codexArguments()).toEqual(FORCED);
  });

  it("gives the settings of a check after the forced ones, since the last one wins", () => {
    const settings = { model_provider: '"fake"', "features.goals": "true" };
    expect(codexArguments(settings)).toEqual([
      ...FORCED,
      ...["-c", 'model_provider="fake"'],
      ...["-c", "features.goals=true"],
    ]);
  });
});
