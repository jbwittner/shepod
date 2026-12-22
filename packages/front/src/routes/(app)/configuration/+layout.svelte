<script lang="ts">
  import { onMount } from "svelte";

  import { setConfigurationContext } from "#lib/configuration-context.ts";
  import { ConfigurationReader, UNREAD_CONFIGURATION } from "#lib/configuration-reader.ts";
  import { connectedAgents } from "#lib/connected-agents.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";

  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();

  /** Delay between two reads of what the core knows, while the page is visible. */
  const REFRESH_INTERVAL_MS = 10_000;

  const workspace = getWorkspace();

  let view = $state.raw(UNREAD_CONFIGURATION);

  const reader = new ConfigurationReader({
    fetcher: fetch,
    onChange: (next) => {
      view = next;
    },
  });

  setConfigurationContext({
    get view() {
      return view;
    },
    reader,
  });

  const warningCount = $derived(
    connectedAgents(workspace.agents ?? [], view.configuration).warningCount,
  );

  onMount(() => {
    void reader.refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void reader.refresh();
      }
    }, REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  });
</script>

{#snippet tab(
  route: "/(app)/configuration" | "/(app)/configuration/agents",
  label: string,
  count: number,
)}
  <a
    href={resolve(route)}
    aria-current={page.url.pathname === resolve(route) ? "page" : undefined}
    class="-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-1 text-muted no-underline hover:text-ink aria-[current=page]:border-brand aria-[current=page]:font-semibold aria-[current=page]:text-ink"
  >
    {label}
    {#if count > 0}
      <span class="rounded-full border border-warning px-2 text-xs font-semibold text-warning">
        {count} to check
      </span>
    {/if}
  </a>
{/snippet}

<div class="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-7">
  <div class="mx-auto flex w-full max-w-[1216px] flex-col gap-5">
    <h1 class="m-0 text-[26px] font-bold">Configuration</h1>
    <nav aria-label="Configuration" class="flex flex-wrap gap-x-5 border-b border-line">
      {@render tab("/(app)/configuration", "Repository", 0)}
      {@render tab("/(app)/configuration/agents", "Connected agents", warningCount)}
    </nav>
    {#if view.isUnread && view.configuration !== undefined}
      <p role="alert" class="m-0 rounded-xl border border-warning px-[18px] py-3">
        The core cannot be reached: what follows may be old. This page tries again by itself.
      </p>
    {/if}
    {@render children()}
  </div>
</div>
