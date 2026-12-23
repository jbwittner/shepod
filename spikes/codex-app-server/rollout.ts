import { z } from "zod";

/** Some tools: only Codex's own are named, since the others may tell what the owner connected. */
export type ToolSummary = { names: string[]; connectorTools: number; otherTools: number };

/** Codex's own tools and groups of tools, as this version names them, and the scenario's tool. */
const KNOWN_NAMES = new Set([
  "apply_patch",
  "clock",
  "clock__curr_time",
  "collaboration",
  "exec",
  "exec_command",
  "followup_task",
  "goals",
  "image_gen__imagegen",
  "image_generation",
  "interrupt_agent",
  "list_agent_models",
  "list_agents",
  "list_mcp_resource_templates",
  "list_mcp_resources",
  "message_user",
  "message_user__request_user_input",
  "multi_agent_v1",
  "read_mcp_resource",
  "request_user_input",
  "request_user_input_async",
  "send_message",
  "send_message_to_user_async",
  "show_file",
  "sleep",
  "spawn_agent",
  "tool_search",
  "update_plan",
  "view_image",
  "wait",
  "wait_agent",
  "web__run",
  "web_search",
  "write_stdin",
]);

/** What starts the name of a tool that comes from an MCP server or from a connector. */
const CONNECTOR_NAME = /^mcp__|codex_apps/;

/** Where the description of a tool, a message and a script name other tools. */
const DESCRIBED_TOOL = /^### `([^`]+)`/gm;
const DEFERRED_BLOCK = /Deferred tool namespaces:\n((?:- .*\n?)*)/g;
const DEFERRED_GROUP = /^- ([^:\n]+):/gm;
const CALLED_TOOL = /\btools\.(\w+)/g;

/** The role of the messages that Codex itself writes. */
const CODEX_ROLE = "developer";

/** A tool as the model gets it: a namespace holds others. */
type Tool = {
  type: string;
  name?: string | undefined;
  description?: string | undefined;
  tools?: Tool[] | undefined;
};

const ToolSchema: z.ZodType<Tool> = z.lazy(() =>
  z.object({
    type: z.string(),
    name: z.string().optional(),
    description: z.string().optional(),
    tools: z.array(ToolSchema).optional(),
  }),
);

/** The lines that are read; each type has some of these fields. */
const LineSchema = z.object({
  type: z.literal("response_item"),
  payload: z.object({
    type: z.string(),
    role: z.string().optional(),
    name: z.string().optional(),
    input: z.string().optional(),
    tools: z.array(ToolSchema).optional(),
    content: z.array(z.object({ text: z.string().optional() })).optional(),
  }),
});
type Item = z.infer<typeof LineSchema>["payload"];

/** Reads the items of a thread's file; a line cut by the end of the file, or of another kind, is left out. */
function readItems(rollout: string): Item[] {
  const items: Item[] = [];
  for (const line of rollout.split("\n")) {
    try {
      const parsed = LineSchema.safeParse(JSON.parse(line));
      if (parsed.success) {
        items.push(parsed.data.payload);
      }
    } catch {
      // Not JSON: Codex may still be writing this line.
    }
  }
  return items;
}

/** Gives what the pattern's group finds in the text, each time. */
function findAll(pattern: RegExp, text: string): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] ?? "");
}

/** Names these tools and those that they describe; a connector's group stands for each of its tools. */
function listTools(tools: Tool[]): string[] {
  return tools.flatMap((tool) => {
    const name = tool.name ?? tool.type;
    let names = [name, ...findAll(DESCRIBED_TOOL, tool.description ?? "")];
    if (tool.tools !== undefined) {
      names = listTools(tool.tools);
      if (CONNECTOR_NAME.test(name)) {
        names = names.map((inner) => `${name}__${inner}`);
      }
    }
    return names;
  });
}

/** Names Codex's own tools in this list, once each, and counts the others. */
function summarize(names: string[]): ToolSummary {
  const uniqueNames = [...new Set(names)].sort();
  const unknownNames = uniqueNames.filter((name) => !KNOWN_NAMES.has(name));
  const connectorNames = unknownNames.filter((name) => CONNECTOR_NAME.test(name));
  return {
    names: uniqueNames.filter((name) => KNOWN_NAMES.has(name)),
    connectorTools: connectorNames.length,
    otherTools: unknownNames.length - connectorNames.length,
  };
}

/**
 * Reads in a thread's own file, under `sessions/`, the tools offered to the model and those it called,
 * even when Codex refused the call; `offered` is undefined when the file does not list them.
 */
export function summarizeTools(rollout: string): {
  offered: ToolSummary | undefined;
  called: ToolSummary;
} {
  const offeredNames: string[] = [];
  const calledNames: string[] = [];
  let isOfferKnown = false;
  for (const item of readItems(rollout)) {
    if (item.type === "additional_tools") {
      isOfferKnown = true;
      offeredNames.push(...listTools(item.tools ?? []));
    } else if (item.type === "message" && item.role === CODEX_ROLE) {
      const text = (item.content ?? []).map((part) => part.text ?? "").join("\n");
      const groups = findAll(DEFERRED_BLOCK, text).flatMap((block) =>
        findAll(DEFERRED_GROUP, block),
      );
      offeredNames.push(...groups);
    } else if (item.name !== undefined) {
      calledNames.push(item.name, ...findAll(CALLED_TOOL, item.input ?? ""));
    }
  }
  let offered: ToolSummary | undefined;
  if (isOfferKnown) {
    offered = summarize(offeredNames);
  }
  return { offered, called: summarize(calledNames) };
}
