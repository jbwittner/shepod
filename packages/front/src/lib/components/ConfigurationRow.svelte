<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = {
    name: string;
    /** Under the name. */
    description?: string | undefined;
    /** Why the row does not open. */
    error?: string | undefined;
    folder?: string | undefined;
    isOpen: boolean;
    /** Whether the detail could not be read. */
    isUnread: boolean;
    ontoggle: () => void;
    /** At the end of the row. */
    summary: Snippet;
    /** Undefined while it is read. */
    detail: Snippet | undefined;
  };

  let { name, description, error, folder, isOpen, isUnread, ontoggle, summary, detail }: Props =
    $props();
</script>

<li class="border-b border-line last:border-b-0">
  <div
    class={[
      "grid gap-x-4 gap-y-1.5 px-4 py-3 md:grid-cols-[1.3fr_1fr_1fr] md:items-center",
      { "bg-selected": isOpen },
    ]}
  >
    <div class="min-w-0">
      {#if error === undefined}
        <button
          type="button"
          aria-expanded={isOpen}
          onclick={ontoggle}
          class="min-h-7 cursor-pointer border-0 bg-transparent p-0 text-left font-semibold wrap-anywhere text-link hover:text-link-hover"
        >
          {name}
        </button>
        {#if description !== undefined}
          <p class="m-0 mt-1 line-clamp-2 text-[13px] wrap-anywhere text-muted">{description}</p>
        {/if}
      {:else}
        <span class="font-semibold wrap-anywhere">{name}</span>
        <p class="m-0 mt-1 text-xs wrap-anywhere text-danger">{error}</p>
      {/if}
    </div>
    <span class="min-w-0 font-mono text-[13px] wrap-anywhere">{folder}</span>
    <div class="flex min-w-0 flex-wrap gap-1.5 text-[13px] text-muted">{@render summary()}</div>
  </div>
  {#if isOpen}
    <div class="border-t border-line bg-surface p-[18px]">
      {#if detail !== undefined}
        {@render detail()}
      {:else if isUnread}
        <p role="alert" class="m-0 text-muted">
          This could not be read. Close it, then open it again in a moment.
        </p>
      {:else}
        <p class="m-0 text-muted">Loading…</p>
      {/if}
    </div>
  {/if}
</li>
