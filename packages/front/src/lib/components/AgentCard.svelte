<script lang="ts">
  import type { AgentSummary } from "@jbwittner/shepod-common";

  import { agentProblem, providerLabel } from "#lib/agent-label.ts";
  import AgentBadge from "#lib/components/AgentBadge.svelte";
  import AgentState from "#lib/components/AgentState.svelte";

  type Props = { agent: AgentSummary; isChosen: boolean; onchoose: () => void };

  let { agent, isChosen, onchoose }: Props = $props();

  const problem = $derived(agentProblem(agent));
</script>

<!-- A card that cannot be chosen says why. -->
<button
  type="button"
  aria-pressed={isChosen}
  disabled={problem !== undefined}
  onclick={onchoose}
  class="flex min-h-[150px] min-w-0 cursor-pointer flex-col items-start gap-2.5 rounded-xl border border-line bg-surface p-4 text-left text-ink hover:border-line-strong disabled:cursor-not-allowed disabled:text-muted disabled:hover:border-line aria-pressed:border-mark aria-pressed:bg-selected"
>
  <AgentBadge name={agent.name} isAvailable={problem === undefined} size={36} />
  <span class="text-[15px] font-bold wrap-anywhere">{agent.name}</span>
  <AgentState {agent} />
  {#if agent.description !== undefined}
    <span class="text-[13px] leading-normal wrap-anywhere">{agent.description}</span>
  {/if}
  <!-- An agent names a model only with its provider. -->
  {#if agent.provider !== undefined}
    <span class="text-xs wrap-anywhere text-muted">
      {providerLabel(agent.provider)}
      {#if agent.model !== undefined}
        · <span class="font-mono">{agent.model}</span>
      {/if}
    </span>
  {/if}
  {#if problem !== undefined}
    <span class="text-xs leading-normal wrap-anywhere text-muted">{problem}</span>
  {/if}
</button>
