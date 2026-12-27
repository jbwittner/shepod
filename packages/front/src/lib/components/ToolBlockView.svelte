<script lang="ts">
  import { isCommandTool } from "@jbwittner/shepod-common";

  import CommandBlock from "#lib/components/CommandBlock.svelte";
  import SubagentBlock from "#lib/components/SubagentBlock.svelte";
  import type { ToolBlock } from "#lib/conversation-view.ts";
  import { TOOL_MARKS } from "#lib/tool-marks.ts";

  type Props = {
    conversationId: string;
    block: ToolBlock;
    /** Called when the user opens or closes it, or a command in it, before the page changes. */
    ontoggle: (isOpen: boolean) => void;
  };

  let { conversationId, block, ontoggle }: Props = $props();

  const marks = $derived(TOOL_MARKS[block.state]);
</script>

<!-- By what is known of it, not by its name: an old conversation holds no work of its sub-agents. -->
{#if block.work !== undefined}
  <SubagentBlock {conversationId} {block} work={block.work} {...marks} {ontoggle} />
{:else if isCommandTool(block.name)}
  <CommandBlock {conversationId} {block} {...marks} {ontoggle} />
{:else}
  <p
    class="m-0 flex gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 font-mono text-xs text-muted"
  >
    <span class={marks.color} aria-hidden="true">{marks.mark}</span>
    <span class="sr-only">Tool {marks.word}:</span>
    <span class="min-w-0 wrap-anywhere">
      <span class="text-ink">{block.name}</span>
      {block.summary}
    </span>
  </p>
{/if}
