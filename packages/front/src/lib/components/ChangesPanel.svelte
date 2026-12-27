<script lang="ts">
  import { onMount } from "svelte";

  import { describeComparison, omittedText, repositoryName, totalLines } from "#lib/change-text.ts";
  import { ChangesReader, type ChangesView, UNREAD_CHANGES } from "#lib/changes-reader.ts";
  import ChangedFileRow from "#lib/components/ChangedFileRow.svelte";

  /** The conversation whose folder is shown: another one needs another panel. */
  let { conversationId }: { conversationId: string } = $props();

  /** What is on screen: a class cannot be followed by Svelte, so it gives a new view each time. */
  let shown = $state.raw<ChangesView>(UNREAD_CHANGES);

  const reader = new ChangesReader({
    // svelte-ignore state_referenced_locally
    conversationId,
    fetcher: fetch,
    onChange: (next) => {
      shown = next;
    },
  });

  const changes = $derived(shown.changes);
  const isEmpty = $derived(
    changes?.repositories.length === 0 &&
      !changes.isSearchCut &&
      changes.omittedRepositories === 0 &&
      changes.looseFiles.length === 0,
  );

  onMount(() => {
    void reader.refresh();
  });
</script>

{#snippet omitted(count: number, thing: "file" | "repository")}
  {@const text = omittedText(count, thing)}
  {#if text !== undefined}
    <p class="m-0 border-t border-line px-4 py-2.5 text-[13px] text-warning">{text}</p>
  {/if}
{/snippet}

<div class="mx-auto flex w-full max-w-[980px] flex-col gap-4 px-6 py-5">
  <div class="flex items-center gap-3 text-[13px] text-muted">
    <p role="status" class="m-0 flex-1">
      {#if shown.isReading}
        Reading the files of the agent…
      {:else if shown.readAt !== undefined}
        Read at {shown.readAt.toLocaleTimeString("en-GB")}
      {/if}
    </p>
    <button
      type="button"
      aria-disabled={shown.isReading}
      onclick={() => reader.refresh()}
      class="min-h-9 cursor-pointer rounded-md border border-line-strong bg-transparent px-3.5 text-sm text-ink hover:bg-surface aria-disabled:cursor-wait aria-disabled:opacity-70"
    >
      Refresh
    </button>
  </div>

  {#if shown.problem !== undefined}
    <p role="alert" class="m-0 text-warning">{shown.problem}</p>
  {/if}

  {#if changes !== undefined}
    {#if changes.isSearchCut}
      <p class="m-0 text-[13px] text-warning">
        The folder is too large to be searched whole: some repositories may be missing.
      </p>
    {/if}
    {#if isEmpty}
      <p class="m-0 text-muted">The folder of this conversation is empty.</p>
    {/if}
    {#each changes.repositories as repository (repository.path)}
      {@const total = totalLines(repository.files)}
      <section
        aria-label={repositoryName(repository.path)}
        class="overflow-hidden rounded-lg border border-line bg-surface"
      >
        <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-4 py-3">
          <h2 class="m-0 text-sm font-semibold wrap-anywhere">{repositoryName(repository.path)}</h2>
          <p
            class={[
              "m-0 min-w-0 flex-1 text-[13px] wrap-anywhere",
              repository.comparedWith === undefined ? "text-warning" : "text-muted",
            ]}
          >
            {describeComparison(repository)}
          </p>
          {#if repository.files.length > 0}
            <p class="m-0 font-mono text-xs">
              <span class="text-online">+{total.added}</span>
              <span class="text-danger">−{total.deleted}</span>
            </p>
          {:else if repository.comparedWith !== undefined && repository.omittedFiles === 0}
            <p class="m-0 text-[13px] text-muted">no change</p>
          {/if}
        </div>
        <ul class="m-0 list-none p-0">
          {#each repository.files as file (file.path)}
            <ChangedFileRow
              {conversationId}
              repository={repository.path}
              {file}
              readAt={shown.readAt}
            />
          {/each}
        </ul>
        {@render omitted(repository.omittedFiles, "file")}
      </section>
    {/each}
    {#if changes.omittedRepositories > 0}
      <div class="rounded-lg border border-line">
        {@render omitted(changes.omittedRepositories, "repository")}
      </div>
    {/if}
    {#if changes.looseFiles.length > 0}
      <section
        aria-label="Files outside of any Git repository"
        class="overflow-hidden rounded-lg border border-line bg-surface"
      >
        <div class="px-4 py-3">
          <h2 class="m-0 text-sm font-semibold">Outside of any Git repository</h2>
          <p class="m-0 mt-1 text-[13px] text-muted">
            Nothing tells what changed in these files: only their names are shown.
          </p>
        </div>
        <ul
          class="m-0 list-none border-t border-line px-4 py-2.5 font-mono text-xs leading-relaxed"
        >
          {#each changes.looseFiles as path, index (index)}
            <li class="wrap-anywhere">{path}</li>
          {/each}
        </ul>
        {@render omitted(changes.omittedLooseFiles, "file")}
      </section>
    {/if}
  {/if}
</div>
