<script lang="ts">
  import type { ChangedFile } from "@jbwittner/shepod-common";
  import { untrack } from "svelte";

  import { CHANGE_LABELS } from "#lib/change-text.ts";
  import { type DiffLine, DiffLineKind, diffLines } from "#lib/diff-lines.ts";
  import { CLOSED_DIFF, DiffReader, type DiffView } from "#lib/diff-reader.ts";

  type Props = {
    conversationId: string;
    /** The path of the repository that holds the file. */
    repository: string;
    file: ChangedFile;
    /** When the list was read: an open diff is read again with it. */
    readAt: Date | undefined;
  };

  let { conversationId, repository, file, readAt }: Props = $props();

  /** The colors of each kind of line. */
  const LINE_CLASSES: Record<DiffLine["kind"], string> = {
    [DiffLineKind.place]: "text-faint",
    [DiffLineKind.same]: "text-ink",
    [DiffLineKind.added]: "bg-online/10 text-online",
    [DiffLineKind.deleted]: "bg-danger/10 text-danger",
    [DiffLineKind.note]: "text-muted italic",
  };

  const diffId = $props.id();

  /** What is on screen: a class cannot be followed by Svelte, so it gives a new view each time. */
  let shown = $state.raw<DiffView>(CLOSED_DIFF);

  // A row keeps its conversation and its file: the list has a key for each.
  const reader = new DiffReader({
    // svelte-ignore state_referenced_locally
    conversationId,
    // svelte-ignore state_referenced_locally
    file: { repository, path: file.path },
    fetcher: fetch,
    onChange: (next) => {
      shown = next;
    },
  });

  const lines = $derived(diffLines(shown.diff?.text ?? ""));

  // A closed file reads nothing.
  $effect(() => {
    if (readAt !== undefined) {
      untrack(() => {
        void reader.refresh();
      });
    }
  });
</script>

{#snippet summary()}
  <span class="w-16 shrink-0 text-muted">{CHANGE_LABELS[file.kind]}</span>
  <span class="min-w-0 flex-1 font-mono text-xs text-ink wrap-anywhere">
    {file.path}
    {#if file.isUncommitted}
      <span
        class="ml-1.5 rounded-full bg-warning-soft px-2 py-0.5 font-sans text-[11px] whitespace-nowrap text-warning"
      >
        not committed
      </span>
    {/if}
  </span>
{/snippet}

<li class="border-t border-line text-[13px]">
  {#if file.lines === undefined}
    <div class="flex items-baseline gap-2.5 py-2 pr-4 pl-10">
      {@render summary()}
      <span class="text-muted">binary or very large, not shown</span>
    </div>
  {:else}
    <button
      type="button"
      aria-expanded={shown.isOpen}
      aria-controls={shown.isOpen ? diffId : undefined}
      onclick={() => reader.toggle()}
      class="flex w-full cursor-pointer items-baseline gap-2.5 border-0 bg-transparent px-4 py-2 text-left text-[13px] -outline-offset-2 hover:bg-selected"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        class={[
          "shrink-0 self-center fill-none stroke-current text-muted",
          { "-rotate-90": !shown.isOpen },
        ]}
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" stroke-width="2" stroke-linecap="round" />
      </svg>
      {@render summary()}
      <span class="shrink-0 font-mono text-xs">
        <span class="text-online">+{file.lines.added}</span>
        <span class="text-danger">−{file.lines.deleted}</span>
      </span>
    </button>
    {#if shown.isOpen}
      <div id={diffId} class="border-t border-line bg-canvas">
        {#if shown.problem !== undefined}
          <p role="alert" class="m-0 px-4 py-2.5 text-warning">{shown.problem}</p>
        {:else if shown.diff === undefined}
          <p class="m-0 px-4 py-2.5 text-muted">Loading…</p>
        {:else if lines.length === 0}
          <p class="m-0 px-4 py-2.5 text-muted">
            This file does not differ any more. Refresh the list.
          </p>
        {:else}
          <!-- Focusable, so that the keyboard scrolls it in every browser. -->
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <div
            role="region"
            aria-label="Diff of {file.path}"
            tabindex="0"
            class="max-h-[60vh] overflow-auto py-1.5 font-mono text-xs leading-relaxed -outline-offset-2"
          >
            <!-- As wide as the longest line, so that the colors go to its end. -->
            <div class="w-max min-w-full">
              {#each lines as line, index (index)}
                <div class={["min-h-[1lh] px-4 whitespace-pre", LINE_CLASSES[line.kind]]}>
                  {line.text}
                </div>
              {/each}
            </div>
          </div>
          {#if shown.diff.isCut}
            <p class="m-0 border-t border-line px-4 py-2.5 text-warning">
              This diff is too long: only its beginning is shown.
            </p>
          {/if}
        {/if}
      </div>
    {/if}
  {/if}
</li>
