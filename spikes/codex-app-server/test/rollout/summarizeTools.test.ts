import { describe, expect, it } from "vitest";

import { summarizeTools } from "../../rollout.ts";

/** One line of a thread's own file: an item of the conversation with the model. */
function itemLine(payload: Record<string, unknown>): string {
  return `${JSON.stringify({ type: "response_item", payload })}\n`;
}

/** The line that gives these tools to the model. */
function toolsLine(tools: unknown[]): string {
  return itemLine({ type: "additional_tools", role: "developer", tools });
}

/** The tool that runs JavaScript, which describes under a title each tool it can call. */
function execTool(names: string[]): Record<string, unknown> {
  const description = names.map((name) => `### \`${name}\`\nDoes something.\n`).join("\n");
  return { type: "custom", name: "exec", description: `Runs JavaScript.\n\n${description}` };
}

/** The line that announces these groups of tools without describing them. */
function deferredLine(namespaces: string[], role = "developer"): string {
  const list = namespaces.map((name) => `- ${name}: Some tools.`).join("\n");
  const text = `<tools>\nDeferred tool namespaces:\n${list}\n</tools>`;
  return itemLine({ type: "message", role, content: [{ type: "input_text", text }] });
}

describe("summarizeTools", () => {
  it("names the tools offered: declared, inside exec, and by group when they are deferred", () => {
    const rollout =
      toolsLine([
        {
          type: "namespace",
          name: "functions",
          tools: [execTool(["exec_command", "show_file"]), { type: "function", name: "wait" }],
        },
        { type: "web_search" },
      ]) + deferredLine(["message_user"]);

    expect(summarizeTools(rollout).offered).toEqual({
      names: ["exec", "exec_command", "message_user", "show_file", "wait", "web_search"],
      connectorTools: 0,
      otherTools: 0,
    });
  });

  it("only counts the tools of the connectors and the unknown ones", () => {
    const rollout =
      toolsLine([
        execTool(["exec_command", "mcp__codex_apps__made_up_send"]),
        { type: "namespace", name: "mcp__made_up", tools: [{ type: "function", name: "wait" }] },
        { type: "function", name: "made_up_tool" },
      ]) + deferredLine(["codex_apps_made_up", "made up group"]);
    const summary = summarizeTools(rollout);

    expect(summary.offered).toEqual({
      names: ["exec", "exec_command"],
      connectorTools: 3,
      otherTools: 2,
    });
    expect(JSON.stringify(summary)).not.toMatch(/made.up/);
  });

  it("names the tools that Codex only offers with an account", () => {
    const rollout = toolsLine([execTool(["image_gen__imagegen", "web__run"])]);

    expect(summarizeTools(rollout).offered).toEqual({
      names: ["exec", "image_gen__imagegen", "web__run"],
      connectorTools: 0,
      otherTools: 0,
    });
  });

  it("does not know what was offered when the file does not say it", () => {
    expect(summarizeTools(itemLine({ type: "message", role: "user" })).offered).toBeUndefined();
    expect(summarizeTools("").offered).toBeUndefined();
  });

  it("names the tools called, even from the JavaScript of exec, and counts the others", () => {
    const input = "text(await tools.exec_command({})); await tools.mcp__made_up__send({});";
    const rollout =
      itemLine({ type: "custom_tool_call", name: "exec", input }) +
      itemLine({ type: "function_call", name: "request_user_input_async", arguments: "{}" }) +
      itemLine({ type: "function_call", name: "made_up_tool", arguments: "{}" });

    expect(summarizeTools(rollout).called).toEqual({
      names: ["exec", "exec_command", "request_user_input_async"],
      connectorTools: 1,
      otherTools: 1,
    });
  });

  it("does not take what a user writes for a list of tools", () => {
    const rollout =
      toolsLine([{ type: "function", name: "wait" }]) + deferredLine(["goals"], "user");

    expect(summarizeTools(rollout).offered?.names).toEqual(["wait"]);
  });

  it("leaves out a line that is not complete, or of another kind", () => {
    const rollout = `${toolsLine([{ type: "function", name: "wait" }])}{"type":"event_msg","payload":{}}\n{"type":"resp`;

    expect(summarizeTools(rollout).offered?.names).toEqual(["wait"]);
  });
});
