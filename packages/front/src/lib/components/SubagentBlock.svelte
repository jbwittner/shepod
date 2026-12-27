<script lang="ts">
  import AgentMarkdown from "#lib/components/AgentMarkdown.svelte";
  import ToolBlockView from "#lib/components/ToolBlockView.svelte";
  import {
    BlockKind,
    type SubagentWork,
    type ToolBlock,
    ToolState,
  } from "#lib/conversation-view.ts";
  import { omittedText, stepsText } from "#lib/subagent-text.ts";

  type Props = {
    conversationId: string;
    block: ToolBlock;
    work: SubagentWork;
    /** How the state of the sub-agent shows: a mark for the eye, a word for a screen reader. */
    mark: string;
    word: string;
    color: string;
    /** Called when the user opens or closes the sub-agent, or a command in it, before the page changes. */
    ontoggle: (isOpen: boolean) => void;
  };

  let { conversationId, block, work, mark, word, color, ontoggle }: Props = $props();

  const workId = $props.id();

  let isOpen = $state(false);

  const omitted = $derived(omittedText(work));
</script>

<div class="rounded-lg border border-line bg-surface text-muted">
  <button
    type="button"
    aria-expanded={isOpen}
    aria-controls={isOpen ? workId : undefined}
    onclick={() => {
      ontoggle(!isOpen);
      isOpen = !isOpen;
    }}
    class="flex w-full cursor-pointer gap-2 rounded-lg border-0 bg-transparent px-3.5 py-2 text-left font-mono text-xs text-muted hover:bg-selected"
  >
    <span class={color} aria-hidden="true">{mark}</span>
    <span class="sr-only">Sub-agent {word}:</span>
    <span class="min-w-0 flex-1 wrap-anywhere">
      <span class="text-ink">{block.name}</span>
      {block.summary}
    </span>
    <span class="shrink-0">{stepsText(work)}</span>
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      class={["shrink-0 self-center fill-none stroke-current", { "-rotate-90": !isOpen }]}
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" stroke-width="2" stroke-linecap="round" />
    </svg>
  </button>
  {#if isOpen}
    <div
      id={workId}
      class="flex flex-col gap-3 border-t border-line px-3.5 py-3 text-[13px] text-ink"
    >
      {#if work.task !== undefined}
        <section aria-label="Task" class="border-l-[3px] border-line pl-3 text-muted">
          <h3 class="m-0 mb-1 text-xs font-semibold">Task</h3>
          <AgentMarkdown content={work.task} isWritten={true} />
        </section>
      {/if}
      <!-- The steps are only ever added at the end: their position identifies them. -->
      {#each work.steps as step, index (index)}
        {#if step.kind === BlockKind.text}
          <AgentMarkdown content={step.text} isWritten={true} />
        {:else}
          <ToolBlockView {conversationId} block={step} {ontoggle} />
        {/if}
      {:else}
        <p class="m-0 text-muted">
          {#if block.state === ToolState.running}No step yet.{:else}No step.{/if}
        </p>
      {/each}
      {#if omitted !== ""}
        <p class="m-0 text-muted">{omitted}</p>
      {/if}
    </div>
  {/if}
</div>
