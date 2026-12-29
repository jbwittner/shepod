<script lang="ts">
  import { pendingDeletionsLabel } from "#lib/agent-label.ts";
  import AgentState from "#lib/components/AgentState.svelte";
  import { getConfigurationContext } from "#lib/configuration-context.ts";
  import { connectedAgents } from "#lib/connected-agents.ts";
  import { getWorkspace } from "#lib/workspace.ts";

  const workspace = getWorkspace();
  const context = getConfigurationContext();

  const connected = $derived(connectedAgents(workspace.agents ?? [], context.view.configuration));
  const hasRepository = $derived(context.view.configuration?.repository !== undefined);
</script>

<svelte:head>
  <title>Connected agents · Configuration · shepod</title>
</svelte:head>

<p class="m-0 text-muted">
  The agents of this Shepod, online or not{#if hasRepository}, and what the repository says of them{/if}.
</p>
{#if connected.problem !== undefined}
  <p class="m-0 rounded-xl border border-warning px-[18px] py-3 leading-relaxed wrap-anywhere">
    No agent can take a message: {connected.problem}
  </p>
{/if}
{#if workspace.agents === undefined}
  <p class="m-0 text-muted">Loading the agents…</p>
{:else if connected.lines.length === 0}
  <p class="m-0 text-muted">There is no agent yet.</p>
{:else}
  <div class="overflow-x-auto rounded-xl border border-line">
    <table class="w-full border-collapse text-left">
      <thead class="bg-surface text-xs text-muted">
        <tr class="border-b border-line">
          <th scope="col" class="px-4 py-3 font-semibold">Agent</th>
          <th scope="col" class="px-4 py-3 font-semibold">State</th>
          {#if hasRepository}
            <th scope="col" class="px-4 py-3 font-semibold">Repository</th>
          {/if}
        </tr>
      </thead>
      <tbody>
        {#each connected.lines as line (line.name)}
          {@const pendingDeletions = pendingDeletionsLabel(line.agent)}
          <tr class="border-b border-line last:border-b-0">
            <th scope="row" class="px-4 py-3 font-semibold wrap-anywhere">{line.name}</th>
            <td class="px-4 py-3">
              <AgentState agent={line.agent} />
              {#if pendingDeletions !== undefined}
                <span class="block text-xs text-muted">{pendingDeletions}</span>
              {/if}
            </td>
            {#if hasRepository}
              <td
                class={[
                  "px-4 py-3 text-[13px] wrap-anywhere",
                  line.isWarning ? "text-warning" : "text-muted",
                ]}
              >
                {#if line.isWarning}<span aria-hidden="true">⚠</span>{/if}
                {line.note}
              </td>
            {/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
