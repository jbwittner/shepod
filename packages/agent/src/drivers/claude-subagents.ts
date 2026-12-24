import {
  AgentProvider,
  isModelOfAnother,
  type ProfileFile,
  ProfileFolder,
  type Subagent,
} from "@jbwittner/shepod-common";
import { stringify } from "yaml";

/** Ends the header for Claude Code, even inside a value: the limits written after it would be lost. */
const HEADER_END = "---";

/** The end of the name of a sub-agent's file. */
const SUBAGENT_EXTENSION = ".md";

/**
 * The files by which Claude Code reads these sub-agents. Checks again what the core checked, and
 * throws for a setting that would lose a limit, or for a model of another provider.
 */
export function subagentFiles(subagents: readonly Subagent[]): ProfileFile[] {
  return subagents.map(({ instructions, ...settings }) => {
    const { name, model } = settings;
    // The errors quote nothing of the repository: they are logged.
    if (model !== undefined && isModelOfAnother(AgentProvider.claudeCode, model)) {
      throw new Error(`a sub-agent uses a model that ${AgentProvider.claudeCode} does not have`);
    }
    const header = stringify(settings, { lineWidth: 0 });
    if (header.includes(HEADER_END)) {
      throw new Error("a setting of a sub-agent holds three dashes");
    }
    const document = `${HEADER_END}\n${header}${HEADER_END}\n${instructions}`;
    return {
      path: `${ProfileFolder.subagents}/${name}${SUBAGENT_EXTENSION}`,
      content: Buffer.from(document).toString("base64"),
      isExecutable: false,
    };
  });
}
