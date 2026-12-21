<script lang="ts">
  import {
    AgentListSchema,
    AgentState,
    type AgentSummary,
    CorePath,
    HttpStatus,
  } from "@jbwittner/shepod-common";

  import { describeAgent } from "#lib/agent-label.ts";
  import ShepodMark from "#lib/components/ShepodMark.svelte";
  import ThemePicker from "#lib/components/ThemePicker.svelte";
  import { CoreState, coreStateFromReadyz, type CoreStateValue } from "#lib/core-state.ts";
  import { FrontPath, SessionStatus, signOut } from "#lib/session.ts";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";

  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  let core = $state<CoreStateValue>(CoreState.checking);
  let agents = $state<AgentSummary[]>([]);
  let isSignOutFailed = $state(false);

  /**
   * Reads the core's readiness and its agents again; the core shows unreachable on any failure, and
   * an ended session goes back to the sign-in page.
   */
  async function refresh(): Promise<void> {
    try {
      const readyz = await fetch(CorePath.readyz);
      core = coreStateFromReadyz(await readyz.json());
      const response = await fetch(CorePath.agents);
      if (response.status === HttpStatus.unauthorized) {
        // The session expired, or SHEPOD_FRONT_TOKEN changed since the page was opened.
        await goto(resolve(FrontPath.login), { refreshAll: true });
      } else {
        const list = AgentListSchema.safeParse(await response.json());
        if (list.success) {
          agents = list.data.agents;
        } else {
          agents = [];
        }
      }
    } catch {
      core = CoreState.unreachable;
      agents = [];
    }
  }

  /** Signs out and goes back to the sign-in page; says so when the core could not sign out. */
  async function leave(): Promise<void> {
    const isSignedOut = await signOut(fetch);
    isSignOutFailed = !isSignedOut;
    if (isSignedOut) {
      await goto(resolve(FrontPath.login), { refreshAll: true });
    }
  }

  $effect(() => {
    // refresh() catches its own failures: nothing is left to await here.
    void refresh();
  });
</script>

<svelte:head>
  <title>shepod</title>
</svelte:head>

<header class="flex items-center justify-between border-b border-line px-5 py-3">
  <div class="flex items-center gap-2.5">
    <ShepodMark size={24} />
    <span class="text-base font-bold tracking-[-0.3px]">shepod</span>
    <span class="font-mono text-xs text-muted">// agents hub</span>
  </div>
  <div class="flex items-center gap-3">
    <ThemePicker />
    {#if data.session.status === SessionStatus.signedIn}
      <span class="font-mono text-xs text-muted">{data.session.actor.name}</span>
    {/if}
    <button
      type="button"
      class="min-h-9 cursor-pointer rounded-lg border border-line-strong bg-transparent px-3 text-[13px] text-ink hover:bg-surface"
      onclick={leave}
    >
      Sign out
    </button>
  </div>
</header>

<main class="mx-auto flex max-w-xl flex-col gap-6 px-5 py-8">
  {#if isSignOutFailed}
    <p role="alert" class="m-0 text-[13px] text-danger">
      The core could not sign you out. Try again in a moment.
    </p>
  {/if}

  <div class="flex items-center justify-between">
    <p class="m-0 text-muted">Core: <span class="font-mono text-ink">{core}</span></p>
    <button
      type="button"
      class="min-h-9 cursor-pointer rounded-lg border border-line-strong bg-transparent px-3 text-[13px] text-ink hover:bg-surface"
      onclick={refresh}
    >
      Refresh
    </button>
  </div>

  <section class="flex flex-col gap-2">
    <h2 class="m-0 text-[13px] font-semibold tracking-wide text-muted uppercase">Agents</h2>
    {#if agents.length === 0}
      <p class="m-0 text-muted">
        No agent declared in the core's <code class="font-mono">SHEPOD_CORE_TOKENS</code>.
      </p>
    {:else}
      <ul
        class="m-0 list-none divide-y divide-line rounded-[14px] border border-line bg-surface p-0"
      >
        {#each agents as agent (agent.name)}
          <li class="flex items-center justify-between px-4 py-3">
            <span class="flex items-center gap-2.5 font-mono">
              <span
                class={[
                  "size-2 rounded-full",
                  agent.state === AgentState.online ? "bg-online" : "bg-faint",
                ]}
                aria-hidden="true"
              ></span>
              {agent.name}
            </span>
            <span
              class={[
                "font-mono text-xs",
                agent.state === AgentState.online ? "text-online" : "text-muted",
              ]}
            >
              {describeAgent(agent)}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</main>
