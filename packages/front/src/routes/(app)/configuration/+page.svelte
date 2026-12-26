<script lang="ts">
  import { onMount } from "svelte";

  import AgentProfileView from "#lib/components/AgentProfileView.svelte";
  import ConfigurationRow from "#lib/components/ConfigurationRow.svelte";
  import {
    configurationWarning,
    describeLastCheck,
    describeVersion,
    versionProblem,
  } from "#lib/configuration.ts";
  import { getConfigurationContext } from "#lib/configuration-context.ts";
  import { type OpenedRow, RowKind } from "#lib/configuration-reader.ts";
  import { getWorkspace } from "#lib/workspace.ts";

  /** Delay between two updates of the time since the last check. */
  const CLOCK_INTERVAL_MS = 1_000;

  const workspace = getWorkspace();
  const context = getConfigurationContext();
  const { reader } = context;

  let now = $state(Date.now());

  const view = $derived(context.view);
  const configuration = $derived(view.configuration);
  /** What keeps both lists from being shown, or what makes them old. */
  const problem = $derived.by(() => {
    let text: string | undefined;
    if (configuration !== undefined) {
      text = versionProblem(configuration);
    }
    return text;
  });
  const warning = $derived.by(() => {
    let text: string | undefined;
    if (configuration !== undefined) {
      text = configurationWarning(configuration, now) ?? problem;
    }
    return text;
  });

  /** The row of this list when it is the one that is open. */
  function openedRow(kind: OpenedRow["kind"], key: string): OpenedRow | undefined {
    let row: OpenedRow | undefined;
    if (view.opened?.kind === kind && view.opened.key === key) {
      row = view.opened;
    }
    return row;
  }

  /** The names of the skills that this agent uses. */
  function skillsOf(agent: string): { folder: string; name: string }[] {
    return (configuration?.skills ?? []).filter((skill) => skill.users.includes(agent));
  }

  /** Has the core check the repository now; the agents' cards depend on what it finds. */
  async function check(): Promise<void> {
    const isAnswered = await reader.check();
    if (isAnswered) {
      await workspace.refresh();
    }
  }

  onMount(() => {
    const clock = setInterval(() => {
      now = Date.now();
    }, CLOCK_INTERVAL_MS);
    return () => {
      clearInterval(clock);
    };
  });
</script>

<svelte:head>
  <title>Configuration · shepod</title>
</svelte:head>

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
    from a Git repository, set <code class="font-mono">SHEPOD_CONFIG_REPOSITORY_URL</code> on the core,
    then restart it.
  </p>
{:else}
  <div class="flex flex-wrap items-center gap-4">
    <p class="m-0 min-w-0 text-muted">
      <span class="font-mono text-[13px] wrap-anywhere">{describeVersion(configuration)}</span>
      · {describeLastCheck(configuration, now)}
    </p>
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
  </div>
  {#if warning !== undefined}
    <!-- Not an alert: the time in it changes, and a screen reader would read it again and again. -->
    <p class="m-0 rounded-xl border border-warning px-[18px] py-3 leading-relaxed wrap-anywhere">
      {warning}
    </p>
  {/if}
  {#if problem === undefined}
    <p class="m-0 rounded-xl border border-line bg-surface px-[18px] py-3 text-[13px] text-muted">
      Read-only here: these settings are changed in the Git repository, and apply from the next
      message.
    </p>

    <section class="flex flex-col gap-2.5" aria-labelledby="agents">
      <h2 id="agents" class="m-0 text-[15px] font-semibold">
        Agents <span class="font-normal text-muted">({configuration.agents.length})</span>
      </h2>
      {#if configuration.agents.length === 0}
        <p class="m-0 text-muted">The repository lists no agent.</p>
      {:else}
        <ul class="m-0 list-none overflow-hidden rounded-xl border border-line p-0">
          {#each configuration.agents as agent (agent.name)}
            {@const row = openedRow(RowKind.agent, agent.name)}
            {@const profile = row?.kind === RowKind.agent ? row.profile : undefined}
            {#snippet summary()}
              <span class="w-full">
                {#if agent.isKnown}
                  in use
                {:else}
                  <span class="rounded-md border border-dashed border-line-strong px-2 py-0.5">
                    unused
                  </span>
                  no agent of this name here
                {/if}
              </span>
              {#each skillsOf(agent.name) as skill (skill.folder)}
                <span
                  class="rounded-md border border-line px-2 py-0.5 font-mono text-xs wrap-anywhere"
                >
                  {skill.name}
                </span>
              {:else}
                no skills
              {/each}
            {/snippet}
            {#snippet detail()}
              {#if profile !== undefined}
                <AgentProfileView {profile} />
              {/if}
            {/snippet}
            <ConfigurationRow
              name={agent.name}
              error={agent.error}
              folder={agent.profile}
              isOpen={row !== undefined}
              isUnread={row?.isUnread ?? false}
              ontoggle={() => reader.toggleAgent(agent.name)}
              {summary}
              detail={profile === undefined ? undefined : detail}
            />
          {/each}
        </ul>
      {/if}
    </section>

    <section class="flex flex-col gap-2.5" aria-labelledby="skills">
      <h2 id="skills" class="m-0 text-[15px] font-semibold">
        Skills <span class="font-normal text-muted">({configuration.skills.length})</span>
      </h2>
      {#if configuration.skills.length === 0}
        <p class="m-0 text-muted">The repository holds no skill.</p>
      {:else}
        <ul class="m-0 list-none overflow-hidden rounded-xl border border-line p-0">
          {#each configuration.skills as skill (skill.folder)}
            {@const row = openedRow(RowKind.skill, skill.folder)}
            {@const document = row?.kind === RowKind.skill ? row.document : undefined}
            {#snippet summary()}
              {#if skill.users.length === 0}
                <span class="rounded-md border border-dashed border-line-strong px-2 py-0.5">
                  unused
                </span>
              {:else}
                <span class="wrap-anywhere">used by {skill.users.join(", ")}</span>
              {/if}
            {/snippet}
            {#snippet detail()}
              <p class="m-0 mb-3 leading-relaxed wrap-anywhere">{skill.description}</p>
              <h3 class="m-0 mb-2 text-sm font-semibold">SKILL.md</h3>
              <!-- As written: its header would not show as Markdown. -->
              <pre
                class="m-0 max-h-96 overflow-auto rounded-md bg-canvas p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{document}</pre>
            {/snippet}
            <ConfigurationRow
              name={skill.name}
              description={skill.description}
              error={skill.error}
              folder={skill.folder}
              isOpen={row !== undefined}
              isUnread={row?.isUnread ?? false}
              ontoggle={() => reader.toggleSkill(skill.folder)}
              {summary}
              detail={document === undefined ? undefined : detail}
            />
          {/each}
        </ul>
      {/if}
      {#if configuration.isSkillListCut === true}
        <p class="m-0 text-[13px] text-muted">
          Some skills are not shown: the list is too long. The agents still have all of theirs.
        </p>
      {/if}
    </section>
  {/if}
{/if}
