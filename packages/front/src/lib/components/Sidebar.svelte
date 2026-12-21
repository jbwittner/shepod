<script lang="ts">
  import {
    type AgentSummary,
    type Conversation,
    ConversationState,
  } from "@jbwittner/shepod-common";

  import { agentProblem } from "#lib/agent-label.ts";
  import AgentBadge from "#lib/components/AgentBadge.svelte";
  import AgentState from "#lib/components/AgentState.svelte";
  import { groupByAgent } from "#lib/conversations.ts";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";

  type Props = {
    /** Undefined until the core gave them once. */
    agents: AgentSummary[] | undefined;
    conversations: Conversation[];
  };

  let { agents, conversations }: Props = $props();

  const groups = $derived(groupByAgent(agents ?? [], conversations));
  const isOnHome = $derived(page.url.pathname === resolve("/(app)"));
</script>

<nav aria-label="Conversations" class="flex min-h-0 flex-1 flex-col gap-3.5 px-3 py-4">
  <a
    href={resolve("/(app)")}
    aria-current={isOnHome ? "page" : undefined}
    class="rounded-lg border border-transparent bg-brand p-3 text-center text-[15px] font-semibold text-on-brand no-underline hover:text-on-brand aria-[current=page]:border-mark aria-[current=page]:bg-selected aria-[current=page]:text-ink"
  >
    + New conversation
  </a>

  <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
    <h2 class="m-0 px-2 text-[11px] font-semibold tracking-[1.5px] text-muted uppercase">Agents</h2>
    {#each groups as group (group.name)}
      {@const isAvailable = group.agent !== undefined && agentProblem(group.agent) === undefined}
      <section class="flex flex-col gap-0.5" aria-label={group.name}>
        <div class="flex items-center gap-2.5 rounded-[10px] border border-line px-3 py-2.5">
          <AgentBadge name={group.name} {isAvailable} size={30} />
          <div class="min-w-0 flex-1">
            <h3 class="m-0 text-sm font-semibold wrap-anywhere">{group.name}</h3>
            {#if group.agent === undefined}
              <p class="m-0 text-xs text-muted">removed from the core</p>
            {:else}
              <AgentState agent={group.agent} />
            {/if}
          </div>
        </div>
        {#if group.conversations.length > 0}
          <ul class="m-0 ml-3.5 list-none p-0">
            {#each group.conversations as conversation (conversation.id)}
              <li>
                <a
                  href={resolve("/(app)/conversations/[id]", { id: conversation.id })}
                  aria-current={page.params.id === conversation.id ? "page" : undefined}
                  class="block rounded-r-md border-l-2 border-transparent px-3 py-2 text-ink no-underline hover:bg-selected hover:text-ink aria-[current=page]:border-mark aria-[current=page]:bg-selected"
                >
                  <span class="block truncate font-semibold">{conversation.title}</span>
                  {#if conversation.state === ConversationState.running}
                    <span class="block text-xs text-muted">running…</span>
                  {/if}
                </a>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}
  </div>
</nav>
