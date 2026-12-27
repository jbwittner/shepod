import { join } from "node:path";

import {
  AgentProvider,
  isModelOfAnother,
  type ProfileFile,
  ProfileFolder,
  type Subagent,
} from "@jbwittner/shepod-common";

/** The end of the name of a sub-agent's file. */
const SUBAGENT_EXTENSION = ".toml";

/** The only character that TOML refuses in a string and that JSON leaves as it is, and its escape. */
const DELETE_CHARACTER = "\u007f";
const ESCAPED_DELETE = String.raw`\u007f`;

/**
 * The files by which Codex reads these sub-agents, whose limits the core and the store refused. Throws
 * for a model of another provider.
 */
export function codexSubagentFiles(subagents: readonly Subagent[]): ProfileFile[] {
  return subagents.map(({ name, description, model, effort, instructions }) => {
    // The error quotes nothing of the repository: it is logged.
    if (model !== undefined && isModelOfAnother(AgentProvider.codex, model)) {
      throw new Error(`a sub-agent uses a model that ${AgentProvider.codex} does not have`);
    }
    const lines = [toLine("name", name), toLine("description", description)];
    if (model !== undefined) {
      lines.push(toLine("model", model));
    }
    if (effort !== undefined) {
      lines.push(toLine("model_reasoning_effort", effort));
    }
    // Codex refuses the whole sub-agent when they are blank.
    if (instructions.trim() !== "") {
      lines.push(toLine("developer_instructions", instructions));
    }
    return {
      path: subagentPath(name),
      content: Buffer.from(lines.join("")).toString("base64"),
      isExecutable: false,
    };
  });
}

/** By its full name: a "features" object would replace all those that codex-settings.ts forces. */
const MULTI_AGENT_FEATURE = "features.multi_agent_v2";

/** The model must not choose the model nor the effort of a sub-agent: the profile and the turn do. */
const MULTI_AGENT_SETTINGS = { enabled: true, expose_spawn_agent_model_overrides: false };

/**
 * The settings of a thread that offer these sub-agents, whose files are in this profile's folder; none
 * without any. The second version of Codex's tools works alike with every model.
 */
export function codexSubagentSettings(
  folder: string,
  subagents: readonly Subagent[],
): Record<string, unknown> {
  let settings: Record<string, unknown> = {};
  if (subagents.length > 0) {
    const agents: Record<string, unknown> = { enabled: true };
    for (const { name } of subagents) {
      agents[name] = { config_file: join(folder, subagentPath(name)) };
    }
    settings = { [MULTI_AGENT_FEATURE]: MULTI_AGENT_SETTINGS, agents };
  }
  return settings;
}

/** The path of a sub-agent's file in the profile's folder. */
function subagentPath(name: string): string {
  return `${ProfileFolder.subagents}/${name}${SUBAGENT_EXTENSION}`;
}

/** This setting as a line of TOML, whose strings are written as those of JSON but for one character. */
function toLine(name: string, value: string): string {
  const text = JSON.stringify(value).replaceAll(DELETE_CHARACTER, ESCAPED_DELETE);
  return `${name} = ${text}\n`;
}
