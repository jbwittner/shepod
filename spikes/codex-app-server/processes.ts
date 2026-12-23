import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { basename, join } from "node:path";

/** Where Linux shows the processes, each in a folder named by its id. */
const PROCESSES_FOLDER = "/proc";
const PROCESS_ID = /^\d+$/;

/** What ends each argument of a command there. */
const ARGUMENT_END = "\0";

/** Tells whether this process runs the command in the folder; false for one that has ended. */
function isRunning(processFolder: string, command: string[], folder: string): boolean {
  let isFound = false;
  try {
    const parts = readFileSync(join(processFolder, "cmdline"), "utf8").split(ARGUMENT_END);
    const [program = "", ...options] = parts.slice(0, -1);
    const isSameCommand =
      [basename(program), ...options].join(ARGUMENT_END) === command.join(ARGUMENT_END);
    isFound = isSameCommand && readlinkSync(join(processFolder, "cwd")) === folder;
  } catch {
    // It ended while it was read, or is another user's.
  }
  return isFound;
}

/** Gives the ids of the processes that run exactly this command in this folder. */
export function findProcesses(
  command: string[],
  folder: string,
  root: string = PROCESSES_FOLDER,
): number[] {
  return readdirSync(root)
    .filter((name) => PROCESS_ID.test(name))
    .filter((name) => isRunning(join(root, name), command, folder))
    .map(Number);
}
