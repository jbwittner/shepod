<script lang="ts">
  import type { AgentProfile, Configuration } from "@jbwittner/shepod-common";
  import { onMount } from "svelte";

  import AgentProfileView from "#lib/components/AgentProfileView.svelte";
  import {
    checkRepository,
    configurationWarning,
    describeLastCheck,
    describeVersion,
    readAgentProfile,
    readConfiguration,
    skillFoldersOf,
  } from "#lib/configuration.ts";
  import { getWorkspace } from "#lib/workspace.ts";

  /** Delay between two reads of what the core knows, while the page is visible. */
  const REFRESH_INTERVAL_MS = 10_000;

  /** Delay between two updates of the time since the last check. */
  const CLOCK_INTERVAL_MS = 1_000;

  const workspace = getWorkspace();

  /** Undefined until the core gave it once. */
  let configuration = $state.raw<Configuration | undefined>(undefined);
  let isUnread = $state(false);
  let now = $state(Date.now());
  let isChecking = $state(false);
  let checkMessage = $state("");
  let chosenName = $state<string | undefined>(undefined);
  let profile = $state.raw<AgentProfile | undefined>(undefined);

  const folders = $derived(skillFoldersOf(configuration?.agents ?? []));
  const warning = $derived.by(() => {
    let text: string | undefined;
    if (configuration !== undefined) {
      text = configurationWarning(configuration, now);
    }
    return text;
  });

  /** Shows this configuration, and reads again the profile shown if the version changed. */
  async function show(next: Configuration): Promise<void> {
    const isNewVersion = next.version?.readAt !== configuration?.version?.readAt;
    configuration = next;
    if (isNewVersion && chosenName !== undefined) {
      await choose(chosenName);
    }
  }

  /** Reads what the core knows; keeps what is shown when the core does not answer. */
  async function refresh(): Promise<void> {
    const next = await readConfiguration(fetch);
    isUnread = next === undefined;
    if (next !== undefined && !isChecking) {
      await show(next);
    }
  }

  /** Has the core check the repository now, then says what it found. */
  async function check(): Promise<void> {
    if (!isChecking) {
      isChecking = true;
      checkMessage = "Checking…";
      const result = await checkRepository(fetch);
      isChecking = false;
      checkMessage = result.message;
      if (result.configuration !== undefined) {
        // The agents' cards depend on it too.
        await Promise.all([show(result.configuration), workspace.refresh()]);
      }
    }
  }

  /** Shows the profile of this agent, unless another one is chosen meanwhile. */
  async function choose(name: string): Promise<void> {
    chosenName = name;
    const next = await readAgentProfile(name, fetch);
    if (chosenName === name) {
      profile = next;
    }
  }

  onMount(() => {
    void refresh();
    const clock = setInterval(() => {
      now = Date.now();
    }, CLOCK_INTERVAL_MS);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(clock);
      clearInterval(timer);
    };
  });
</script>

<svelte:head>
  <title>Configuration · shepod</title>
</svelte:head>

<div class="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-7">
  <div class="mx-auto flex w-full max-w-[1216px] flex-col gap-5">
    <div class="flex flex-wrap items-end gap-4">
      <div class="min-w-0">
        <h1 class="m-0 text-[26px] font-bold">Configuration</h1>
        {#if configuration?.repository !== undefined}
          <p class="m-0 mt-1.5 text-muted">
            <span class="font-mono text-[13px] wrap-anywhere">
              {describeVersion(configuration)}
            </span>
            · {describeLastCheck(configuration, now)}
          </p>
        {/if}
      </div>
      {#if configuration?.repository !== undefined}
        <div class="ml-auto flex flex-wrap items-center gap-3">
          <span role="status" class="text-[13px] text-muted">{checkMessage}</span>
          <button
            type="button"
            aria-disabled={isChecking}
            onclick={check}
            class="min-h-11 cursor-pointer rounded-lg border-0 bg-brand px-4 font-semibold text-on-brand aria-disabled:cursor-progress aria-disabled:opacity-70"
          >
            Fetch
          </button>
        </div>
      {/if}
    </div>

    {#if configuration === undefined}
      <p class="m-0 text-muted">
        {#if isUnread}
          The core cannot be reached. This page tries again by itself.
        {:else}
          Loading the configuration…
        {/if}
      </p>
    {:else if configuration.repository === undefined}
      <p class="m-0 max-w-prose leading-relaxed text-muted">
        No repository is set: every agent has the default settings. To give them profiles and skills
        from a Git repository, set <code class="font-mono">SHEPOD_CONFIG_REPOSITORY_URL</code> on the
        core, then restart it.
      </p>
    {:else}
      {#if warning !== undefined}
        <!-- Not an alert: the time in it changes, and a screen reader would read it again and again. -->
        <p
          class="m-0 rounded-xl border border-warning px-[18px] py-3 leading-relaxed wrap-anywhere"
        >
          {warning}
        </p>
      {/if}
      <p class="m-0 rounded-xl border border-line bg-surface px-[18px] py-3 text-[13px] text-muted">
        Read-only here: these settings are changed in the Git repository, and apply from the next
        message.
      </p>

      <section class="flex flex-col gap-2.5" aria-labelledby="matrix">
        <h2 id="matrix" class="m-0 text-[15px] font-semibold">Agents and skill folders</h2>
        {#if configuration.agents.length === 0}
          <p class="m-0 text-muted">There is no agent yet.</p>
        {:else}
          <div class="overflow-x-auto rounded-xl border border-line">
            <table class="w-full min-w-[560px] border-collapse text-left">
              <thead class="bg-surface text-xs text-muted">
                <tr class="border-b border-line">
                  <th scope="col" class="px-4 py-3 font-semibold">Agent</th>
                  <th scope="col" class="px-4 py-3 font-semibold">Profile</th>
                  {#each folders as folder (folder)}
                    <th scope="col" class="px-4 py-3 font-mono font-semibold wrap-break-word">
                      {folder}
                    </th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each configuration.agents as agent (agent.name)}
                  <tr
                    class={[
                      "border-b border-line last:border-b-0",
                      { "bg-selected": agent.name === chosenName },
                    ]}
                  >
                    <th scope="row" class="px-4 py-3 font-normal">
                      {#if agent.error === undefined}
                        <button
                          type="button"
                          aria-pressed={agent.name === chosenName}
                          onclick={() => choose(agent.name)}
                          class="min-h-7 cursor-pointer border-0 bg-transparent p-0 text-left font-semibold wrap-anywhere text-link hover:text-link-hover"
                        >
                          {agent.name}
                        </button>
                      {:else}
                        <span class="font-semibold wrap-anywhere">{agent.name}</span>
                        <p class="m-0 mt-1 text-xs wrap-anywhere text-danger">{agent.error}</p>
                      {/if}
                      {#if !agent.isKnown}
                        <p class="m-0 mt-1 text-xs text-muted">
                          The core has no agent of this name.
                        </p>
                      {/if}
                    </th>
                    <td class="px-4 py-3 font-mono text-[13px] wrap-break-word">
                      {#if agent.profile !== undefined}
                        {agent.profile}
                      {:else if agent.error === undefined}
                        <span class="text-muted">default settings</span>
                      {/if}
                    </td>
                    {#each folders as folder (folder)}
                      <td class="px-4 py-3">
                        {#if agent.skillFolders.includes(folder)}
                          <span class="font-bold text-online" aria-hidden="true">✓</span>
                          <span class="sr-only">yes</span>
                        {/if}
                      </td>
                    {/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>

      {#if profile !== undefined && profile.name === chosenName}
        <AgentProfileView {profile} />
      {/if}
    {/if}
  </div>
</div>
