<script lang="ts">
  import AgentMarkdown from "#lib/components/AgentMarkdown.svelte";
  import {
    BlockKind,
    ToolState,
    type ToolStateValue,
    TurnState,
    type TurnView,
  } from "#lib/conversation-view.ts";

  type Props = {
    turn: TurnView;
    /** True while the message waits for the end of another turn. */
    isQueued: boolean;
    /** Name of the agent; undefined until it is known. */
    agent: string | undefined;
  };

  let { turn, isQueued, agent }: Props = $props();

  /** How each state of a tool shows: a mark for the eye, a word for a screen reader. */
  const TOOL_MARKS: Record<ToolStateValue, { mark: string; word: string; color: string }> = {
    [ToolState.running]: { mark: "…", word: "running", color: "text-warning" },
    [ToolState.done]: { mark: "✓", word: "done", color: "text-online" },
    [ToolState.failed]: { mark: "✗", word: "failed", color: "text-danger" },
  };

  const isRunning = $derived(turn.state === TurnState.running);
</script>

<article class="flex flex-col gap-3.5">
  <div class="max-w-[min(620px,90%)] self-end">
    <span class="sr-only">You:</span>
    <p
      class="m-0 rounded-xl bg-selected px-4 py-3 leading-normal wrap-anywhere whitespace-pre-wrap"
    >
      {turn.message}
    </p>
    {#if isQueued}
      <p class="m-0 mt-1 text-right text-xs text-muted">waiting for the current turn</p>
    {/if}
  </div>

  <!-- The blocks are only ever added at the end: their position identifies them. -->
  {#each turn.blocks as block, index (index)}
    {#if block.kind === BlockKind.text}
      <AgentMarkdown
        content={block.text}
        isWritten={!isRunning || index < turn.blocks.length - 1}
      />
    {:else if block.kind === BlockKind.tool}
      {@const { mark, word, color } = TOOL_MARKS[block.state]}
      <p
        class="m-0 flex gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 font-mono text-xs text-muted"
      >
        <span class={color} aria-hidden="true">{mark}</span>
        <span class="sr-only">Tool {word}:</span>
        <span class="min-w-0 wrap-anywhere">
          <span class="text-ink">{block.name}</span>
          {block.summary}
        </span>
      </p>
    {:else}
      <p class="m-0 border-l-[3px] border-warning py-1 pl-3.5">
        Context lost: the agent starts over.
      </p>
    {/if}
  {/each}

  {#if isRunning}
    <p class="m-0 text-muted">{agent ?? "The agent"} is working…</p>
  {:else if turn.state === TurnState.stopped}
    <p class="m-0 text-[13px] text-muted">This turn was stopped.</p>
  {:else if turn.state === TurnState.failed}
    <p
      class="m-0 rounded-lg border border-danger px-3.5 py-2 text-[13px] wrap-anywhere text-danger"
    >
      This turn failed: {turn.error}
    </p>
  {/if}

  {#if turn.models.length > 0}
    <p class="m-0 font-mono text-xs wrap-anywhere text-muted">
      <span class="sr-only">Model:</span>
      {turn.models.join(", ")}
    </p>
  {/if}
</article>
