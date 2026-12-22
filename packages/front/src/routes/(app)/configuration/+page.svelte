<script lang="ts">
  import { onMount } from "svelte";

  import AgentProfileView from "#lib/components/AgentProfileView.svelte";
  import {
    configurationWarning,
    describeLastCheck,
    describeVersion,
    skillFoldersOf,
  } from "#lib/configuration.ts";
  import { ConfigurationReader, UNREAD_CONFIGURATION } from "#lib/configuration-reader.ts";
  import { getWorkspace } from "#lib/workspace.ts";

  /** Delay between two reads of what the core knows, while the page is visible. */
  const REFRESH_INTERVAL_MS = 10_000;

  /** Delay between two updates of the time since the last check. */
  const CLOCK_INTERVAL_MS = 1_000;

  const workspace = getWorkspace();

  let view = $state.raw(UNREAD_CONFIGURATION);
  let now = $state(Date.now());

  const reader = new ConfigurationReader({
    fetcher: fetch,
    onChange: (next) => {
      view = next;
    },
  });

  const configuration = $derived(view.configuration);
  const folders = $derived(skillFoldersOf(configuration?.agents ?? []));
  const warning = $derived.by(() => {
    let text: string | undefined;
    if (configuration !== undefined) {
      text = configurationWarning(configuration, now);
    }
    return text;
  });

  /** Has the core check the repository now; the agents' cards depend on what it finds. */
  async function check(): Promise<void> {
    const isAnswered = await reader.check();
    if (isAnswered) {
      await workspace.refresh();
    }
  }

  onMount(() => {
    void reader.refresh();
    const clock = setInterval(() => {
      now = Date.now();
    }, CLOCK_INTERVAL_MS);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void reader.refresh();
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
          <span role="status" class="text-[13px] text-muted">{view.checkMessage}</span>
          <button
            type="button"
            aria-disabled={view.isChecking}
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
        {#if view.isUnread}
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
      {#if view.isUnread}
        <p role="alert" class="m-0 rounded-xl border border-warning px-[18px] py-3">
          The core cannot be reached: what follows may be old. This page tries again by itself.
        </p>
      {/if}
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
                      { "bg-selected": agent.name === view.chosenName },
                    ]}
                  >
                    <th scope="row" class="px-4 py-3 font-normal">
                      {#if agent.error === undefined}
                        <button
                          type="button"
                          aria-pressed={agent.name === view.chosenName}
                          onclick={() => reader.choose(agent.name)}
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

      <!-- The profile appears below the table: a screen reader is told so. -->
      <p role="status" class={["m-0 text-muted", { "sr-only": !view.isProfileUnread }]}>
        {#if view.isProfileUnread}
          The profile of {view.chosenName} could not be read. Choose the agent again in a moment.
        {:else if view.profile !== undefined}
          The profile of {view.profile.name} is shown below.
        {/if}
      </p>
      {#if view.profile !== undefined}
        <AgentProfileView profile={view.profile} />
      {/if}
    {/if}
  </div>
</div>
