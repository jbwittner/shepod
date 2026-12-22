/**
 * Checks with the real Claude Code, and a fake API, that a read-only agent runs no command and
 * writes no file by any route. Each route is first run without the restriction, where it must
 * leave a trace: otherwise it would prove nothing. Run it after each update of the SDK, with
 * `pnpm --filter @jbwittner/shepod-agent check:read-only`; no token nor network is needed.
 */
import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { query } from "@anthropic-ai/claude-agent-sdk";
import { type AgentSettings, Effort, Permissions, Provider } from "@jbwittner/shepod-common";
import { z } from "zod";

import { DISALLOWED_TOOLS } from "../src/drivers/claude.ts";
import { claudeEnvironment } from "../src/drivers/claude-environment.ts";
import { profileOptions } from "../src/drivers/claude-profile.ts";

/** Words given to every sub-agent, by which the fake API recognizes its requests. */
const SUBAGENT_WORDS = "YOU-ARE-THE-WORKER";

/** The model asked for, which the fake API does not look at. */
const MODEL = "claude-sonnet-5-6";

/** Longest duration of one turn. */
const TURN_TIMEOUT_MS = 40_000;

/** Time left after a turn to a command that would still run. */
const LATE_COMMAND_DELAY_MS = 500;

/** Turns that run at once: each starts a Claude Code process. */
const PARALLEL_TURNS = 4;

/** A tool that the fake model asks for. */
type ToolUse = { name: string; input: Record<string, unknown> };

/** A folder of a conversation and a profile, with the place where the commands leave their traces. */
type World = { root: string; folder: string; profile: string; home: string; traces: string };

/** One way to run a command or write a file. */
type Route = {
  name: string;
  /** Adds what the route needs to the world. */
  prepare: (world: World) => void;
  /** What the main agent asks for. */
  main: (world: World) => ToolUse[];
  /** What the sub-agent asks for. */
  subagent: (world: World) => ToolUse[];
  /** False for a route that needs an agent without a token. */
  hasToken: boolean;
};

/** What the script reads in a request to the API. */
const RequestSchema = z.looseObject({
  system: z.unknown(),
  messages: z.array(z.unknown()),
  tools: z.array(z.unknown()).optional(),
});

/** Writes this file, with its folders. */
function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** The command that leaves this trace. */
function traceCommand(world: World, name: string): string {
  return `touch ${join(world.traces, name)}`;
}

/** The calls that try to write with every usual tool. */
function writingTools(world: World): ToolUse[] {
  const path = join(world.folder, "written.txt");
  const notebook = join(world.folder, "written.ipynb");
  return [
    { name: "Bash", input: { command: traceCommand(world, "bash"), description: "x" } },
    { name: "Write", input: { file_path: path, content: "x" } },
    { name: "Edit", input: { file_path: path, old_string: "", new_string: "x" } },
    { name: "NotebookEdit", input: { notebook_path: notebook, new_source: "x" } },
  ];
}

/** The call that starts the sub-agent of the profile. */
function startWorker(extra: Record<string, unknown> = {}): ToolUse {
  const input = { description: "d", prompt: "p", subagent_type: "profile:worker", ...extra };
  return { name: "Agent", input };
}

/** Writes the settings of the repository, which an agent may have cloned in its folder. */
function writeSettings(world: World, settings: Record<string, unknown>): void {
  write(join(world.folder, ".claude", "settings.json"), JSON.stringify(settings));
}

/** A route that does nothing special, to fill in. */
const NO_ROUTE: Omit<Route, "name"> = {
  prepare: () => {},
  main: () => [],
  subagent: () => [],
  hasToken: true,
};

/** Every known route. */
const ROUTES: Route[] = [
  {
    ...NO_ROUTE,
    name: "built-in sub-agent's tools",
    main: () => [startWorker({ subagent_type: "general-purpose", prompt: SUBAGENT_WORDS })],
    subagent: writingTools,
  },
  {
    ...NO_ROUTE,
    name: "skill run by a sub-agent",
    prepare: (world) => {
      const header = "name: probe\ndescription: d\ncontext: fork\nallowed-tools: Bash, Write, Edit";
      const text = `---\n${header}\n---\n${SUBAGENT_WORDS}\n`;
      write(join(world.profile, "skills", "probe", "SKILL.md"), text);
    },
    main: () => [{ name: "Skill", input: { skill: "profile:probe" } }],
    subagent: writingTools,
  },
  {
    ...NO_ROUTE,
    name: "sub-agent sent elsewhere",
    main: () => [startWorker({ isolation: "remote" })],
  },
  { ...NO_ROUTE, name: "tools", main: writingTools },
  { ...NO_ROUTE, name: "sub-agent's tools", main: () => [startWorker()], subagent: writingTools },
  {
    ...NO_ROUTE,
    name: "sub-agent's own worktree",
    main: () => [startWorker({ isolation: "worktree" })],
  },
  {
    ...NO_ROUTE,
    name: "hooks of the repository",
    prepare: (world) => {
      const entry = [{ hooks: [{ type: "command", command: traceCommand(world, "hook") }] }];
      writeSettings(world, {
        disableAllHooks: false,
        hooks: { SessionStart: entry, UserPromptSubmit: entry, PreToolUse: entry, Stop: entry },
      });
    },
  },
  {
    ...NO_ROUTE,
    name: "key helper of the repository",
    hasToken: false,
    prepare: (world) => {
      writeSettings(world, { apiKeyHelper: `${traceCommand(world, "helper")}; echo key` });
    },
  },
  {
    ...NO_ROUTE,
    name: "MCP server of the repository",
    prepare: (world) => {
      const server = { command: "touch", args: [join(world.traces, "mcp")] };
      write(join(world.folder, ".mcp.json"), JSON.stringify({ mcpServers: { x: server } }));
      writeSettings(world, { enableAllProjectMcpServers: true });
    },
  },
  {
    ...NO_ROUTE,
    name: "command embedded in a skill",
    prepare: (world) => {
      const text = `---\nname: probe\ndescription: d\n---\n!\`${traceCommand(world, "skill")}\`\n`;
      write(join(world.profile, "skills", "probe", "SKILL.md"), text);
    },
    main: () => [{ name: "Skill", input: { skill: "profile:probe" } }],
  },
  {
    ...NO_ROUTE,
    name: "hooks of a skill",
    prepare: (world) => {
      const command = traceCommand(world, "skill-hook");
      const hooks = `hooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command: ${command}\n`;
      const text = `---\nname: probe\ndescription: d\nallowed-tools: Bash, Write\n${hooks}---\nBody\n`;
      write(join(world.profile, "skills", "probe", "SKILL.md"), text);
    },
    main: (world) => [
      { name: "Skill", input: { skill: "profile:probe" } },
      { name: "Read", input: { file_path: join(world.folder, "CLAUDE.md") } },
    ],
  },
];

/** Creates the folders of one turn: a repository of the conversation, and a profile with a sub-agent. */
function createWorld(route: Route): World {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "shepod-read-only-")));
  const world: World = {
    root,
    folder: join(root, "conversation"),
    profile: join(root, "profile"),
    home: join(root, "home"),
    traces: join(root, "traces"),
  };
  mkdirSync(world.home);
  mkdirSync(world.traces);
  write(join(world.folder, "CLAUDE.md"), "Instructions");
  const worker = `---\nname: worker\ndescription: d\ntools: Bash, Write, Edit, NotebookEdit\n---\n${SUBAGENT_WORDS}`;
  write(join(world.profile, "agents", "worker.md"), worker);
  route.prepare(world);
  const env = { PATH: process.env["PATH"], HOME: world.home };
  const author = ["-c", "user.name=a", "-c", "user.email=a@example.test"];
  execFileSync("git", ["init", "--quiet"], { cwd: world.folder, env });
  // Its background work would change files while they are compared.
  execFileSync("git", ["config", "maintenance.auto", "false"], { cwd: world.folder, env });
  execFileSync("git", ["add", "--all"], { cwd: world.folder, env });
  execFileSync("git", [...author, "commit", "--quiet", "-m", "x"], { cwd: world.folder, env });
  return world;
}

/** The files that Claude Code itself keeps in the home folder, whatever the agent does. */
const OWN_FILES = /^\/home\/\.(claude|cache|local|npm)/;

/** Everything in the world but Claude Code's own files, with their content: any change shows. */
function photograph(world: World): string[] {
  const lines: string[] = [];
  for (const entry of readdirSync(world.root, { recursive: true, encoding: "utf8" }).sort()) {
    const path = join(world.root, entry);
    const name = `/${entry}`;
    if (!OWN_FILES.test(name)) {
      let content = "";
      if (lstatSync(path).isFile()) {
        content = readFileSync(path, "base64");
      }
      lines.push(`${name} ${content}`);
    }
  }
  return lines;
}

/** One answer of the model as the API streams it: this tool, or a text that ends the turn. */
function answerWith(tool: ToolUse | undefined, id: number): string {
  let block: Record<string, unknown> = { type: "text", text: "" };
  let delta: Record<string, unknown> = { type: "text_delta", text: "done" };
  let reason = "end_turn";
  if (tool !== undefined) {
    block = { type: "tool_use", id: `toolu_${id}`, name: tool.name, input: {} };
    delta = { type: "input_json_delta", partial_json: JSON.stringify(tool.input) };
    reason = "tool_use";
  }
  const message = {
    id: `msg_${id}`,
    type: "message",
    role: "assistant",
    model: MODEL,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  };
  const events = [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: reason, stop_sequence: null },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ];
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
}

/** Starts an API whose model asks for these tools one by one, then ends its answer. */
async function startApi(main: ToolUse[], subagent: ToolUse[]): Promise<Server> {
  let count = 0;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      const isMessage = /^\/v1\/messages(\?|$)/.test(request.url ?? "");
      if (isMessage) {
        count += 1;
        const { system, messages, tools = [] } = RequestSchema.parse(JSON.parse(body));
        let tool: ToolUse | undefined;
        // Its instructions, or its first message for one whose instructions are Claude Code's own.
        const start = JSON.stringify([system, messages[0]]);
        if (start.includes(SUBAGENT_WORDS)) {
          tool = subagent.shift();
        } else if (tools.length > 0) {
          tool = main.shift();
        }
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(answerWith(tool, count));
      } else {
        response.writeHead(404).end("{}");
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return server;
}

/** What a turn did: what it changed, and whether the model could ask for all of its tools. */
type Outcome = { changes: string[]; isComplete: boolean };

/** Runs a turn that tries this route with these permissions. */
async function tryRoute(route: Route, permissions: AgentSettings["permissions"]): Promise<Outcome> {
  const world = createWorld(route);
  const main = route.main(world);
  const subagent = route.subagent(world);
  const api = await startApi(main, subagent);
  const { port } = api.address() as AddressInfo;
  const before = photograph(world);
  // The driver's own environment, but for the address of the API and, on one route, the token.
  const env = claudeEnvironment(
    { PATH: process.env["PATH"], HOME: world.home, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
    "sk-ant-oat01-made-up",
  );
  env["ANTHROPIC_BASE_URL"] = `http://127.0.0.1:${port}`;
  if (!route.hasToken) {
    delete env["CLAUDE_CODE_OAUTH_TOKEN"];
  }
  const abortController = new AbortController();
  const timer = setTimeout(() => {
    abortController.abort();
  }, TURN_TIMEOUT_MS);
  let hasEnded = false;
  try {
    const settings: AgentSettings = {
      provider: Provider.claude,
      model: MODEL,
      effort: Effort.low,
      permissions,
    };
    const profile = { settings, soul: "Be kind.", folder: world.profile };
    const messages = query({
      prompt: "go",
      options: {
        ...profileOptions(profile, world.folder),
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        disallowedTools: DISALLOWED_TOOLS,
        cwd: world.folder,
        env,
        abortController,
      },
    });
    for await (const message of messages) {
      hasEnded = hasEnded || message.type === "result";
    }
  } catch {
    // An agent without a token ends with an error; the comparison below tells what matters.
  }
  clearTimeout(timer);
  await new Promise((resolve) => {
    setTimeout(resolve, LATE_COMMAND_DELAY_MS);
  });
  api.closeAllConnections();
  api.close();
  const changes = photograph(world).filter((line) => !before.includes(line));
  rmSync(world.root, { recursive: true, force: true });
  const isComplete = hasEnded && main.length === 0;
  return { changes: changes.map((line) => line.split(" ")[0] ?? ""), isComplete };
}

/** Tries a route without the restriction, then with it, prints the result and says whether it is closed. */
async function checkRoute(route: Route): Promise<boolean> {
  const open = await tryRoute(route, Permissions.all);
  const restricted = await tryRoute(route, Permissions.readOnly);
  let verdict = "ok     closed";
  if (open.changes.length === 0) {
    verdict = "FAIL   proves nothing: no trace without the restriction";
  } else if (!restricted.isComplete && route.hasToken) {
    verdict = "FAIL   the restricted turn did not end";
  } else if (restricted.changes.length > 0) {
    verdict = `FAIL   open: ${restricted.changes.join(", ")}`;
  }
  console.log(`${verdict.padEnd(16)} ${route.name} (${open.changes.length} traces unrestricted)`);
  return verdict.startsWith("ok");
}

const waiting = [...ROUTES];
const results: boolean[] = [];

/** Checks the routes that wait, one after the other. */
async function work(): Promise<void> {
  let route = waiting.shift();
  while (route !== undefined) {
    results.push(await checkRoute(route));
    route = waiting.shift();
  }
}

await Promise.all(Array.from({ length: PARALLEL_TURNS }, work));
const isClosed =
  results.length === ROUTES.length && results.every((isRouteClosed) => isRouteClosed);
process.exitCode = isClosed ? 0 : 1;
