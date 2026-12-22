<script lang="ts">
  import type { AgentProfile } from "@jbwittner/shepod-common";

  import AgentMarkdown from "#lib/components/AgentMarkdown.svelte";
  import { describeSettings } from "#lib/configuration.ts";

  /** What an agent receives with each message. */
  let { profile }: { profile: AgentProfile } = $props();

  const settings = $derived(describeSettings(profile.settings));
</script>

<section
  aria-label="Profile of {profile.name}"
  class="flex flex-col gap-5 rounded-xl border border-line bg-surface p-[18px]"
>
  <h2 class="m-0 text-[17px] font-bold wrap-anywhere">{profile.name}</h2>
  <dl class="m-0 grid grid-cols-2 gap-3.5 md:grid-cols-4">
    {#each settings as { label, value } (label)}
      <div>
        <dt class="text-xs text-muted">{label}</dt>
        <dd class="m-0 mt-1 font-mono text-[13px] wrap-anywhere">{value}</dd>
      </div>
    {/each}
  </dl>
  <div class="grid gap-5 lg:grid-cols-2">
    <div class="flex min-w-0 flex-col gap-2.5">
      <h3 class="m-0 text-sm font-semibold">SOUL.md</h3>
      {#if profile.soul === undefined}
        <p class="m-0 text-muted">This agent has none.</p>
      {:else}
        <div class="rounded-lg border border-line px-4 py-3.5">
          <AgentMarkdown content={profile.soul} isWritten={true} />
        </div>
      {/if}
      {#if profile.subagents.length > 0}
        <h3 class="m-0 mt-2.5 text-sm font-semibold">Sub-agents</h3>
        <ul class="m-0 flex list-none flex-col gap-2.5 p-0">
          {#each profile.subagents as subagent (subagent.name)}
            <li class="rounded-lg border border-line px-3.5 py-3">
              <span class="font-mono text-[13px] font-bold wrap-anywhere">{subagent.name}</span>
              <p class="m-0 mt-1 text-[13px] wrap-anywhere">{subagent.description}</p>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
    <div class="flex min-w-0 flex-col gap-2.5">
      <h3 class="m-0 text-sm font-semibold">Skills</h3>
      {#if profile.skills.length === 0}
        <p class="m-0 text-muted">This agent has none.</p>
      {:else}
        <ul class="m-0 flex list-none flex-col gap-2.5 p-0">
          {#each profile.skills as skill (skill.name)}
            <li class="rounded-lg border border-line px-3.5 py-3">
              <div class="flex flex-wrap items-baseline gap-2.5">
                <span class="font-mono text-[13px] font-bold wrap-anywhere">{skill.name}</span>
                <span class="font-mono text-xs wrap-anywhere text-muted">{skill.folder}</span>
              </div>
              <p class="m-0 mt-1 text-[13px] wrap-anywhere">{skill.description}</p>
              <details class="mt-1.5">
                <summary class="min-h-6 cursor-pointer text-[13px] text-link">SKILL.md</summary>
                <!-- As written: its header would not show as Markdown. -->
                <pre
                  class="m-0 mt-2 max-h-96 overflow-auto rounded-md bg-canvas p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{skill.document}</pre>
              </details>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
</section>
