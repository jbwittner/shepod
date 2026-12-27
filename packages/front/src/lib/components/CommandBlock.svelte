<script lang="ts">
  import { CLOSED_COMMAND, CommandReader, type CommandView } from "#lib/command-reader.ts";
  import { describeCommand } from "#lib/command-text.ts";
  import { type ToolBlock, ToolState } from "#lib/conversation-view.ts";

  type Props = {
    conversationId: string;
    block: ToolBlock;
    /** How the state of the command shows: a mark for the eye, a word for a screen reader. */
    mark: string;
    word: string;
    color: string;
    /** Called when the user opens or closes the command, before the page changes. */
    ontoggle: (isOpen: boolean) => void;
  };

  let { conversationId, block, mark, word, color, ontoggle }: Props = $props();

  const detailId = $props.id();

  /** What is on screen: a class cannot be followed by Svelte, so it gives a new view each time. */
  let shown = $state.raw<CommandView>(CLOSED_COMMAND);

  // The block of a command keeps its conversation and its number.
  const reader = new CommandReader({
    // svelte-ignore state_referenced_locally
    conversationId,
    // svelte-ignore state_referenced_locally
    number: block.number,
    fetcher: fetch,
    onChange: (next) => {
      shown = next;
    },
  });

  const isRunning = $derived(block.state === ToolState.running);

  // A command that is open when it ends shows its output; a closed one reads nothing.
  $effect(() => {
    if (!isRunning) {
      void reader.refresh();
    }
  });
</script>

<div class="rounded-lg border border-line bg-surface font-mono text-xs text-muted">
  <button
    type="button"
    aria-expanded={shown.isOpen}
    aria-controls={shown.isOpen ? detailId : undefined}
    onclick={() => {
      ontoggle(!shown.isOpen);
      void reader.toggle();
    }}
    class="flex w-full cursor-pointer gap-2 rounded-lg border-0 bg-transparent px-3.5 py-2 text-left font-mono text-xs text-muted hover:bg-selected"
  >
    <span class={color} aria-hidden="true">{mark}</span>
    <span class="sr-only">Tool {word}:</span>
    <span class="min-w-0 flex-1 wrap-anywhere">
      <span class="text-ink">{block.name}</span>
      {block.summary}
    </span>
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      class={["shrink-0 self-center fill-none stroke-current", { "-rotate-90": !shown.isOpen }]}
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" stroke-width="2" stroke-linecap="round" />
    </svg>
  </button>
  {#if shown.isOpen}
    <div id={detailId} class="flex flex-col gap-3 border-t border-line px-3.5 py-3">
      {#if shown.details !== undefined}
        {@const { blocks, notices } = describeCommand(shown.details, isRunning)}
        {#each blocks as { label, start, cut, end, isError } (label)}
          <section aria-label={label}>
            <h3 class="m-0 mb-1 font-sans text-xs font-semibold text-muted">
              {label}
              <!-- Also here: the notice is far below the start of the text. -->
              {#if cut !== undefined}
                <span class="font-normal text-warning">(cut)</span>
              {/if}
            </h3>
            <!-- Focusable, so that the keyboard scrolls it in every browser. -->
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div
              role="region"
              aria-label="{label}, text"
              tabindex="0"
              class={[
                "max-h-96 overflow-y-auto rounded-md border border-line bg-canvas px-3 py-2 leading-normal",
                isError ? "text-danger" : "text-ink",
              ]}
            >
              <pre class="m-0 font-mono wrap-anywhere whitespace-pre-wrap">{start}</pre>
              {#if cut !== undefined}
                <p
                  class="m-0 my-2 border-l-[3px] border-warning py-1 pl-3 font-sans text-[13px] text-warning"
                >
                  {cut}
                </p>
                <pre class="m-0 font-mono wrap-anywhere whitespace-pre-wrap">{end}</pre>
              {/if}
            </div>
          </section>
        {/each}
        <!-- They would speak of an output that was not read yet. -->
        {#if !shown.isOutdated}
          {#each notices as notice (notice)}
            <p class="m-0 font-sans text-[13px]">{notice}</p>
          {/each}
        {/if}
      {/if}
      {#if shown.isUnread}
        <p role="alert" class="m-0 font-sans text-[13px]">
          This could not be read. Close it, then open it again in a moment.
        </p>
      {:else if shown.isOutdated}
        <p class="m-0 font-sans text-[13px]">Loading…</p>
      {/if}
    </div>
  {/if}
</div>
