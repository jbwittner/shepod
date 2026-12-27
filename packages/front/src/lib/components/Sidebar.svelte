<script lang="ts">
  import {
    type AgentSummary,
    type Conversation,
    ConversationState,
  } from "@jbwittner/shepod-common";

  import { isAgentAvailable } from "#lib/agent-label.ts";
  import { newConversationSearch } from "#lib/agent-link.ts";
  import { openStorage } from "#lib/browser-storage.ts";
  import AgentBadge from "#lib/components/AgentBadge.svelte";
  import AgentState from "#lib/components/AgentState.svelte";
  import QuotaGauges from "#lib/components/QuotaGauges.svelte";
  import { type AgentGroup, groupByAgent, shownConversations } from "#lib/conversations.ts";
  import {
    isEveryHistoryFolded,
    readFoldedAgents,
    saveFoldedAgents,
    toggleEveryHistory,
    toggleFoldedAgent,
  } from "#lib/folded-agents.ts";
  import type { QuotaGauge } from "#lib/quotas.ts";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";

  type Props = {
    /** Undefined until the core gave them once. */
    agents: AgentSummary[] | undefined;
    conversations: Conversation[];
    gauges: QuotaGauge[];
    /** Why the lists may be old; undefined while they are not. */
    notice: string | undefined;
  };

  let { agents, conversations, gauges, notice }: Props = $props();

  const storage = openStorage(() => localStorage);

  const groups = $derived(groupByAgent(agents ?? [], conversations));
  const isOnHome = $derived(page.url.pathname === resolve("/(app)"));

  /** Names of the agents whose conversations are hidden, except those that wait for an answer. */
  let folded = $state.raw<string[]>(readFoldedAgents(storage));

  const hasHistory = $derived(groups.some((group) => group.conversations.length > 0));

  /** Hides the conversations of these agents only, at once and for the next visits. */
  function fold(names: string[]): void {
    folded = names;
    saveFoldedAgents(storage, names);
  }
</script>

{#snippet identity(group: AgentGroup, isAvailable: boolean)}
  <AgentBadge name={group.name} {isAvailable} size={30} />
  <div class="min-w-0 flex-1">
    <h3 class="m-0 text-sm font-semibold wrap-anywhere">{group.name}</h3>
    {#if group.agent === undefined}
      <p class="m-0 text-xs text-muted">removed from the core</p>
    {:else}
      <AgentState agent={group.agent} />
    {/if}
  </div>
{/snippet}

<nav aria-label="Conversations" class="flex min-h-0 flex-1 flex-col gap-3.5 px-3 py-4">
  <a
    href={resolve("/(app)")}
    aria-current={isOnHome ? "page" : undefined}
    class="rounded-lg border border-transparent bg-brand p-3 text-center text-[15px] font-semibold text-on-brand no-underline hover:text-on-brand aria-[current=page]:border-mark aria-[current=page]:bg-selected aria-[current=page]:text-ink"
  >
    + New conversation
  </a>

  <div role="status" class="empty:hidden">
    {#if notice !== undefined}
      <p class="m-0 px-2 text-[13px] text-warning">{notice}</p>
    {/if}
  </div>

  <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
    <div class="flex items-center justify-between px-2">
      <h2 class="m-0 text-[11px] font-semibold tracking-[1.5px] text-muted uppercase">Agents</h2>
      {#if hasHistory}
        <button
          type="button"
          onclick={() => {
            fold(toggleEveryHistory(groups, folded));
          }}
          class="cursor-pointer rounded border-0 bg-transparent px-1 py-0.5 text-xs text-muted hover:text-ink"
        >
          {isEveryHistoryFolded(groups, folded) ? "Expand all" : "Collapse all"}
        </button>
      {/if}
    </div>
    {#each groups as group (group.name)}
      {@const isAvailable = isAgentAvailable(agents ?? [], group.name)}
      {@const isFolded = folded.includes(group.name)}
      {@const shown = shownConversations(group.conversations, isFolded)}
      <section class="flex flex-col gap-0.5" aria-label={group.name}>
        <div class="flex items-stretch rounded-[10px] border border-line">
          {#if isAvailable}
            <a
              href="{resolve('/(app)')}{newConversationSearch(group.name)}"
              title="New conversation with {group.name}"
              class="flex min-w-0 flex-1 items-center gap-2.5 rounded-[9px] px-3 py-2.5 text-ink no-underline hover:bg-selected hover:text-ink"
            >
              {@render identity(group, isAvailable)}
            </a>
          {:else}
            <div class="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5">
              {@render identity(group, isAvailable)}
            </div>
          {/if}
          {#if group.conversations.length > 0}
            <button
              type="button"
              aria-label="Conversations with {group.name}"
              aria-expanded={!isFolded}
              onclick={() => {
                fold(toggleFoldedAgent(folded, group.name));
              }}
              class="grid w-10 shrink-0 cursor-pointer place-items-center rounded-[9px] border-0 bg-transparent text-muted hover:bg-selected hover:text-ink"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                class={["fill-none stroke-current", { "-rotate-90": isFolded }]}
                aria-hidden="true"
              >
                <path d="M6 9l6 6 6-6" stroke-width="2" stroke-linecap="round" />
              </svg>
            </button>
          {/if}
        </div>
        {#if shown.length > 0}
          <ul class="m-0 ml-3.5 list-none p-0">
            {#each shown as conversation (conversation.id)}
              {@const isWaiting = conversation.state === ConversationState.waiting}
              <li>
                <a
                  href={resolve("/(app)/conversations/[id]", { id: conversation.id })}
                  aria-current={page.params.id === conversation.id ? "page" : undefined}
                  class={[
                    "block rounded-r-md border-l-2 px-3 py-2 text-ink no-underline hover:bg-selected hover:text-ink aria-[current=page]:bg-selected",
                    {
                      "relative isolate border-warning before:absolute before:inset-0 before:-z-10 before:rounded-r-md before:bg-warning-soft hover:before:bg-warning-selected aria-[current=page]:before:bg-warning-selected motion-safe:before:animate-pulse aria-[current=page]:ring-1 aria-[current=page]:ring-warning aria-[current=page]:ring-inset":
                        isWaiting,
                    },
                    { "border-transparent aria-[current=page]:border-mark": !isWaiting },
                  ]}
                >
                  <span class="block truncate font-semibold">{conversation.title}</span>
                  {#if conversation.state === ConversationState.running}
                    <span class="block text-xs text-muted">running…</span>
                  {:else if isWaiting}
                    <span class="block text-xs">waits for your answer</span>
                  {/if}
                </a>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}
  </div>

  <QuotaGauges {gauges} />
</nav>
