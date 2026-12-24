/** The processes of this machine, for the checks that must leave none behind: on macOS and on Linux. */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Where Linux shows its processes; macOS has only `ps`, which small Linux images lack. */
const PROCESSES_FOLDER = "/proc";
const PROCESS_ID = /^\d+$/;

/** One line of `ps`: the process, its parent and its command. */
const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(.*)$/;
const PS_ARGUMENTS = ["-axww", "-o", "pid=,ppid=,command="];

/** A process, with its command as one text. */
export type RunningProcess = { pid: number; parent: number; command: string };

/** Reads one process of Linux; undefined when it has ended, or is a zombie, which has no command. */
function readProcess(name: string): RunningProcess | undefined {
  let found: RunningProcess | undefined;
  try {
    const folder = join(PROCESSES_FOLDER, name);
    const command = readFileSync(join(folder, "cmdline"), "utf8").replaceAll("\0", " ").trim();
    // After the name of the program, which may hold spaces: the state, then the parent.
    const [, parent] = readFileSync(join(folder, "stat"), "utf8")
      .replace(/^.*\) /s, "")
      .split(" ");
    if (command !== "") {
      found = { pid: Number(name), parent: Number(parent), command };
    }
  } catch {
    // It ended while it was read.
  }
  return found;
}

/** Every process that runs now, but for the `ps` that lists them. */
export function listProcesses(): RunningProcess[] {
  const processes: RunningProcess[] = [];
  if (existsSync(join(PROCESSES_FOLDER, "self", "cmdline"))) {
    for (const name of readdirSync(PROCESSES_FOLDER)) {
      if (PROCESS_ID.test(name)) {
        const found = readProcess(name);
        if (found !== undefined) {
          processes.push(found);
        }
      }
    }
  } else {
    let { status, stdout } = spawnSync("ps", PS_ARGUMENTS, { encoding: "utf8" });
    if (status === null) {
      // The Ctrl+C that ends a check also reached it: without its list, nothing would be cleaned.
      ({ status, stdout } = spawnSync("ps", PS_ARGUMENTS, { encoding: "utf8" }));
    }
    if (status !== 0) {
      throw new Error("the processes were not listed");
    }
    const lines = stdout.split("\n");
    for (const line of lines) {
      const [, pid, parent, command = ""] = PS_LINE.exec(line) ?? [];
      if (pid !== undefined && !command.includes(PS_ARGUMENTS.join(" "))) {
        processes.push({ pid: Number(pid), parent: Number(parent), command });
      }
    }
  }
  return processes;
}

/** The processes that this one started, and those that they started. */
export function listDescendants(pid: number): RunningProcess[] {
  const processes = listProcesses();
  const descendants: RunningProcess[] = [];
  const parents = [pid];
  for (const parent of parents) {
    for (const child of processes.filter((candidate) => candidate.parent === parent)) {
      descendants.push(child);
      parents.push(child.pid);
    }
  }
  return descendants;
}

/** Those of these processes that still run: another one may have taken the number of one that ended. */
export function keepRunning(processes: RunningProcess[]): RunningProcess[] {
  const running = listProcesses();
  return processes.filter(({ pid, command }) =>
    running.some((found) => found.pid === pid && found.command === command),
  );
}
