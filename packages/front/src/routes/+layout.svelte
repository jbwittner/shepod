<script lang="ts">
  import "./layout.css";

  import favicon from "#lib/assets/favicon.svg";
  import { openStorage } from "#lib/browser-storage.ts";
  import { applyTheme, readTheme } from "#lib/theme.ts";

  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();

  // The page starts dark; a saved light or system theme replaces it as soon as the app runs.
  applyTheme(document.documentElement, readTheme(openStorage(() => localStorage)));
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
</svelte:head>

{@render children()}
