<script lang="ts">
  import { openStorage } from "#lib/browser-storage.ts";
  import ThemePicker from "#lib/components/ThemePicker.svelte";
  import type { CoreStateValue } from "#lib/core-state.ts";
  import { draftUploads } from "#lib/draft-uploads.ts";
  import { openInputs } from "#lib/open-inputs.ts";
  import { pendingCancels } from "#lib/pending-cancels.ts";
  import { signOut } from "#lib/session.ts";
  import { leaveBrowserClean } from "#lib/sign-out.ts";
  import { signOutState } from "#lib/sign-out-state.ts";
  import { getWorkspace } from "#lib/workspace.ts";

  /** The core's state, and the signed-in actor's name when the session could be read. */
  let { core, actorName }: { core: CoreStateValue; actorName: string | undefined } = $props();

  const workspace = getWorkspace();

  let isSignOutFailed = $state(false);

  /** Signs out and goes to the sign-in page, leaving no draft; says so when the core could not sign out. */
  async function leave(): Promise<void> {
    const isSignedOut = await signOut(fetch);
    isSignOutFailed = !isSignedOut;
    if (isSignedOut) {
      await leaveBrowserClean({
        leave: () => workspace.leave(),
        drafts: openStorage(() => localStorage),
        session: openStorage(() => sessionStorage),
        texts: { cancels: pendingCancels, inputs: openInputs, uploads: draftUploads },
        state: signOutState,
      });
    }
  }
</script>

<div class="flex flex-wrap items-center gap-3">
  {#if isSignOutFailed}
    <p role="alert" class="m-0 text-[13px] text-danger">
      The core could not sign you out. Try again in a moment.
    </p>
  {/if}
  <span class="text-xs text-muted">Core: <span class="font-mono text-ink">{core}</span></span>
  <ThemePicker />
  {#if actorName !== undefined}
    <span class="font-mono text-xs text-muted">{actorName}</span>
  {/if}
  <button
    type="button"
    class="min-h-9 cursor-pointer rounded-lg border border-line-strong bg-transparent px-3 text-[13px] text-ink hover:bg-surface"
    onclick={leave}
  >
    Sign out
  </button>
</div>
