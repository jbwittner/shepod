<script lang="ts">
  import "./layout.css";

  import favicon from "#lib/assets/favicon.svg";
  import { openStorage } from "#lib/browser-storage.ts";
  import { draftUploads } from "#lib/draft-uploads.ts";
  import { openInputs } from "#lib/open-inputs.ts";
  import { pendingCancels } from "#lib/pending-cancels.ts";
  import { FrontPath } from "#lib/session.ts";
  import { finishSignOut, followSignOut } from "#lib/sign-out.ts";
  import { signOutState } from "#lib/sign-out-state.ts";
  import { applyTheme, readTheme } from "#lib/theme.ts";
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";

  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();

  // The page starts dark; a saved light or system theme replaces it as soon as the app runs.
  applyTheme(document.documentElement, readTheme(openStorage(() => localStorage)));

  const session = openStorage(() => sessionStorage);

  afterNavigate(() => {
    finishSignOut({ state: signOutState, session });
  });
</script>

<!-- Here, and not in the application's layout: a tab on the sign-in page hears of a sign-out too. -->
<svelte:window
  onstorage={(event: StorageEvent) => {
    void followSignOut(event, {
      pathname: page.url.pathname,
      leave: () => goto(resolve(FrontPath.login), { refreshAll: true }),
      session,
      texts: { cancels: pendingCancels, inputs: openInputs, uploads: draftUploads },
      state: signOutState,
    });
  }}
/>

<svelte:head>
  <link rel="icon" href={favicon} />
</svelte:head>

{@render children()}
