<script lang="ts">
  import { AgentListSchema, type AgentSummary, ReadySchema } from "@shepod/front-api";

  let core = $state<"checking…" | "ready" | "shutting down" | "unreachable">("checking…");
  let agents = $state<AgentSummary[]>([]);

  async function refresh() {
    try {
      const ready = ReadySchema.safeParse(await (await fetch("/readyz")).json());
      core = !ready.success
        ? "unreachable"
        : ready.data.status === "ready"
          ? "ready"
          : "shutting down";
      const list = AgentListSchema.safeParse(await (await fetch("/api/agents")).json());
      agents = list.success ? list.data.agents : [];
    } catch {
      core = "unreachable";
      agents = [];
    }
  }

  function describe(agent: AgentSummary): string {
    const version = agent.agentVersion ? ` · v${agent.agentVersion}` : "";
    return `${agent.state}${version}${agent.needsUpdate ? " · needs updating" : ""}`;
  }

  $effect(() => {
    refresh();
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
    <p class="mt-2 text-sm text-gray-600">No agent declared in the core's core_tokens/.</p>
  {:else}
    <ul class="mt-2 divide-y rounded border">
      {#each agents as agent (agent.name)}
        <li class="flex items-center justify-between px-4 py-2">
          <span class="font-mono">{agent.name}</span>
          <span class={["text-sm", agent.state === "online" ? "text-green-700" : "text-gray-500"]}>
            {describe(agent)}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</main>
