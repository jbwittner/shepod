<script lang="ts">
  import {
    AgentListSchema,
    AgentState,
    type AgentSummary,
    CorePath,
  } from "@jbwittner/shepod-common";

  import { describeAgent } from "#lib/agent-label.ts";
  import { CoreState, coreStateFromReadyz, type CoreStateValue } from "#lib/core-state.ts";

  let core = $state<CoreStateValue>(CoreState.checking);
  let agents = $state<AgentSummary[]>([]);

  /** Reads the core's readiness and its agents again; the core shows unreachable on any failure. */
  async function refresh(): Promise<void> {
    try {
      const readyz = await fetch(CorePath.readyz);
      core = coreStateFromReadyz(await readyz.json());
      const response = await fetch(CorePath.agents);
      const list = AgentListSchema.safeParse(await response.json());
      if (list.success) {
        agents = list.data.agents;
      } else {
        agents = [];
      }
    } catch {
      core = CoreState.unreachable;
      agents = [];
    }
  }

  $effect(() => {
    // refresh() catches its own failures: nothing is left to await here.
    void refresh();
  });
</script>

<main class="mx-auto max-w-xl p-8">
  <div class="flex items-center justify-between">
    <h1 class="text-2xl font-semibold">Shepod</h1>
    <button
      type="button"
      class="rounded border px-3 py-1 text-sm hover:bg-gray-50"
      onclick={refresh}
    >
      Refresh
    </button>
  </div>
  <p class="mt-2 text-sm text-gray-600">Core: {core}</p>

  <h2 class="mt-8 text-lg font-medium">Agents</h2>
  {#if agents.length === 0}
    <p class="mt-2 text-sm text-gray-600">No agent declared in the core's SHEPOD_CORE_TOKENS.</p>
  {:else}
    <ul class="mt-2 divide-y rounded border">
      {#each agents as agent (agent.name)}
        <li class="flex items-center justify-between px-4 py-2">
          <span class="font-mono">{agent.name}</span>
          <span
            class={[
              "text-sm",
              agent.state === AgentState.online ? "text-green-700" : "text-gray-500",
            ]}
          >
            {describeAgent(agent)}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</main>
