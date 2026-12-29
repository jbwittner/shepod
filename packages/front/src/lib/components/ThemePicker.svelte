<script lang="ts">
  import { openStorage } from "#lib/browser-storage.ts";
  import { applyTheme, readTheme, saveTheme, Theme, type ThemeValue } from "#lib/theme.ts";

  /** The label of each theme's pill. */
  const LABELS: Record<ThemeValue, string> = {
    [Theme.dark]: "Dark",
    [Theme.light]: "Light",
    [Theme.system]: "System",
  };

  const storage = openStorage(() => localStorage);

  let theme = $state<ThemeValue>(readTheme(storage));

  /** Shows this theme at once and keeps it for the next visits. */
  function choose(chosen: ThemeValue): void {
    theme = chosen;
    applyTheme(document.documentElement, chosen);
    saveTheme(storage, chosen);
  }
</script>

<!-- The pills of the design's "Appearance" setting: the chosen one, aria-pressed, is filled. -->
<div role="group" aria-label="Theme" class="flex gap-1.5">
  {#each Object.values(Theme) as option (option)}
    <button
      type="button"
      aria-pressed={theme === option}
      onclick={() => {
        choose(option);
      }}
      class="cursor-pointer rounded-full border border-line bg-transparent px-3 py-1.5 text-[13px] text-muted hover:text-ink aria-pressed:bg-selected aria-pressed:font-semibold aria-pressed:text-ink"
    >
      {LABELS[option]}
    </button>
  {/each}
</div>
