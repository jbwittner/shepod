import type { CommandDetails, KeptText } from "@jbwittner/shepod-common";

/** The names of the texts of a command. */
export const BlockLabel = { command: "Command", output: "Output", error: "Error" } as const;

/** One of the values of BlockLabel. */
export type BlockLabelValue = (typeof BlockLabel)[keyof typeof BlockLabel];

/** A text of a command, whole in start; or cut, which says how much is missing between start and end. */
export type CommandBlock = {
  label: BlockLabelValue;
  start: string;
  cut?: string;
  end: string;
  isError: boolean;
};

/** What an open command shows: its texts, then what there is to say of them. */
export type CommandDescription = { blocks: CommandBlock[]; notices: string[] };

/** Writes a number of characters the way the page's language does: 184,320. */
const COUNT_FORMAT = new Intl.NumberFormat("en");

const NOTHING_KEPT =
  "No details were kept for this command: it ran before this feature, with an older agent, " +
  "or while the core was away.";

/** What to show of these details, for a command that still runs or that ended. */
export function describeCommand(details: CommandDetails, isRunning: boolean): CommandDescription {
  const { command, output, error, exitCode, isOutputCut } = details;
  const blocks: CommandBlock[] = [];
  const notices: string[] = [];
  const isOutputEmpty = output?.start === "";
  const isEndUnknown = output === undefined && error === undefined;
  if (command !== undefined) {
    blocks.push(blockOf(BlockLabel.command, command));
  }
  if (output !== undefined && !isOutputEmpty) {
    blocks.push(blockOf(BlockLabel.output, output));
  }
  if (error !== undefined) {
    blocks.push(blockOf(BlockLabel.error, error));
  }
  if (isRunning && isEndUnknown) {
    notices.push("The output shows here once the command ends.");
  } else if (command === undefined && isEndUnknown) {
    notices.push(NOTHING_KEPT);
  } else if (isEndUnknown) {
    notices.push("The output was not kept.");
  } else if (isOutputEmpty) {
    notices.push("No output.");
  }
  if (isOutputCut === true) {
    notices.push("This output was already cut before it reached Shepod: some of it is missing.");
  }
  if (exitCode !== undefined && exitCode !== 0) {
    notices.push(`Exit code: ${exitCode}`);
  }
  return { blocks, notices };
}

/** How this text shows under this label. */
function blockOf(label: BlockLabelValue, { start, omitted, end }: KeptText): CommandBlock {
  const isError = label === BlockLabel.error;
  let block: CommandBlock = { label, start: start + end, end: "", isError };
  if (omitted > 0) {
    const unit = omitted === 1 ? "character" : "characters";
    const cut = `${label} cut: ${COUNT_FORMAT.format(omitted)} ${unit} not kept`;
    block = { label, start, cut, end, isError };
  }
  return block;
}
