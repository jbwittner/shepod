<script lang="ts">
  import type { Snippet } from "svelte";

  import ShepodMark from "#lib/components/ShepodMark.svelte";
  import { resolve } from "$app/paths";

  /** What stands before the name of the application, and at the end of the header. */
  let { before, children }: { before?: Snippet; children?: Snippet } = $props();
</script>

<header class="flex items-center gap-3 border-b border-line px-5 py-2.5">
  {@render before?.()}
  <a
    href={resolve("/(app)")}
    class="mr-auto flex items-center gap-2.5 text-ink no-underline hover:text-ink"
  >
    <ShepodMark size={24} />
    <span class="text-base font-bold tracking-[-0.3px]">shepod</span>
    <span class="font-mono text-xs text-muted">// agents hub</span>
  </a>
  {@render children?.()}
</header>
