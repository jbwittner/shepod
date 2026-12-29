<script lang="ts">
  import type { AgentProviderValue } from "@jbwittner/shepod-common";

  import AgentMarkdown from "#lib/components/AgentMarkdown.svelte";
  import SentFiles from "#lib/components/SentFiles.svelte";
  import ToolBlockView from "#lib/components/ToolBlockView.svelte";
  import { BlockKind, QuestionState, TurnState, type TurnView } from "#lib/conversation-view.ts";
  import { messageStart } from "#lib/conversations.ts";
  import type { MessageCancel } from "#lib/pending-cancels.ts";
  import { replyText } from "#lib/question-form.ts";
  import { turnStatus } from "#lib/turn-status.ts";

  type Props = {
    conversationId: string;
    /** Called when the user opens or closes a command or a sub-agent, before the page changes. */
    oncommandtoggle: (isOpen: boolean) => void;
    turn: TurnView;
    /** True while the message waits for the end of another turn. */
    isQueued: boolean;
    /** True while the turn waits for the user's answer. */
    isAsking: boolean;
    /** False while a question is open: the text would be sent as its answer. */
    canEdit: boolean;
    /** The cancel asked for this message; undefined when there is none. */
    cancel: MessageCancel | undefined;
    onedit: () => void;
    onremove: () => void;
    /** Name of the agent; undefined until it is known. */
    agent: string | undefined;
    /** Who runs the agent; undefined until it is known. */
    provider: AgentProviderValue | undefined;
  };

  let {
    conversationId,
    oncommandtoggle,
    turn,
    isQueued,
    isAsking,
    canEdit,
    cancel,
    onedit,
    onremove,
    agent,
    provider,
  }: Props = $props();

  const isRunning = $derived(turn.state === TurnState.running);
  const editLabel = $derived(cancel?.isEdit === true ? "Taking back…" : "Edit");
  const removeLabel = $derived(cancel?.isEdit === false ? "Removing…" : "Remove");
</script>

{#snippet userText(text: string)}
  <span class="sr-only">You:</span>
  <p class="m-0 rounded-xl bg-selected px-4 py-3 leading-normal wrap-anywhere whitespace-pre-wrap">
    {text}
  </p>
{/snippet}

<!-- Not "disabled": a button that is would lose the focus. -->
{#snippet waitingButton(label: string, onclick: () => void)}
  <button
    type="button"
    aria-label={`${label} "${messageStart(turn.message)}"`}
    aria-disabled={cancel !== undefined}
    {onclick}
    class="cursor-pointer rounded border-0 bg-transparent px-1 py-0.5 text-xs text-muted hover:text-ink aria-disabled:cursor-wait aria-disabled:opacity-70 aria-disabled:hover:text-muted"
  >
    {label}
  </button>
{/snippet}

<article class="flex flex-col gap-3.5">
  <div class="flex max-w-[min(620px,90%)] flex-col items-end self-end">
    {#if turn.attachments !== undefined}
      <SentFiles attachments={turn.attachments} />
    {/if}
    {@render userText(turn.message)}
    {#if turn.state === TurnState.waiting}
      <div class="mt-1 flex flex-wrap items-center justify-end gap-x-1 text-xs text-muted">
        {#if isQueued}
          <p class="m-0 px-1">waiting for the current turn</p>
          <span aria-hidden="true">·</span>
        {/if}
        {#if canEdit}
          {@render waitingButton(editLabel, onedit)}
          <span aria-hidden="true">·</span>
        {/if}
        {@render waitingButton(removeLabel, onremove)}
      </div>
    {/if}
  </div>

  <!-- The blocks are only ever added at the end: their position identifies them. -->
  {#each turn.blocks as block, index (index)}
    <!-- On its own, so that a new kind of block never shows as this notice. -->
    {#if block.kind === BlockKind.contextLost}
      <p class="m-0 border-l-[3px] border-warning py-1 pl-3.5">
        Context lost: the agent starts over.
      </p>
    {/if}
    {#if block.kind === BlockKind.text}
      <AgentMarkdown
        content={block.text}
        isWritten={!isRunning || index < turn.blocks.length - 1}
      />
    {:else if block.kind === BlockKind.tool}
      <ToolBlockView {conversationId} {block} ontoggle={oncommandtoggle} />
    {:else if block.kind === BlockKind.question}
      <div class="flex flex-col gap-2 border-l-[3px] border-warning py-1 pl-3.5">
        <span class="sr-only">Question:</span>
        {#each block.questions as one, position (position)}
          <p class="m-0 leading-normal wrap-anywhere whitespace-pre-wrap">{one.question}</p>
          <!-- Numbered like the card that is gone, so that "the second one" keeps its meaning. -->
          {#if block.state !== QuestionState.open && one.options.length > 0}
            <ol
              aria-label="Choices"
              class="m-0 flex list-none flex-wrap gap-x-3.5 gap-y-1 p-0 text-[13px] text-muted"
            >
              {#each one.options as option, rank (rank)}
                <li class="min-w-0 wrap-anywhere">
                  <span class="font-mono">{rank + 1}</span>
                  {option.label}
                </li>
              {/each}
            </ol>
          {/if}
        {/each}
      </div>
      {#if block.reply !== undefined}
        <div class="max-w-[min(620px,90%)] self-end">
          {@render userText(replyText(block.questions, block.reply))}
        </div>
      {:else if block.state === QuestionState.timedOut}
        <p class="m-0 text-[13px] text-muted">Nobody answered in time: the agent decides alone.</p>
      {:else if block.state === QuestionState.cancelled}
        <p class="m-0 text-[13px] text-muted">The question was closed without an answer.</p>
      {/if}
    {/if}
  {/each}

  {#if isRunning}
    <p class="m-0 text-muted">{turnStatus(agent, provider, isAsking)}</p>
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
