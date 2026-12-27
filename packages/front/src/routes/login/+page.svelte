<script lang="ts">
  import { openStorage } from "#lib/browser-storage.ts";
  import ShepodMark from "#lib/components/ShepodMark.svelte";
  import ThemePicker from "#lib/components/ThemePicker.svelte";
  import { takeReturnConversation } from "#lib/return-path.ts";
  import { SessionStatus, signIn, signInMessage, SignInResult } from "#lib/session.ts";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";

  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  let token = $state("");
  let isTokenShown = $state(false);
  let isSigningIn = $state(false);
  let message = $state<string | undefined>(undefined);

  // Shown before any attempt when the session could not even be read.
  const isCoreUnreachable = $derived(data.session.status === SessionStatus.unreachable);

  /** Sends the token to the core: opens the conversation that was left, or the home page, or shows why not. */
  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    isSigningIn = true;
    const result = await signIn(token, fetch);
    message = signInMessage(result);
    if (result === SignInResult.signedIn) {
      const id = takeReturnConversation(openStorage(() => sessionStorage));
      if (id === undefined) {
        await goto(resolve("/(app)"), { refreshAll: true });
      } else {
        await goto(resolve("/(app)/conversations/[id]", { id }), { refreshAll: true });
      }
    }
    isSigningIn = false;
  }
</script>

<svelte:head>
  <title>Sign in · shepod</title>
</svelte:head>

<main class="flex min-h-dvh flex-col items-center justify-center gap-7 px-5 py-10">
  <div class="flex flex-col items-center gap-3">
    <ShepodMark />
    <h1 class="m-0 text-[30px] font-bold tracking-[-0.5px]">shepod</h1>
    <div class="font-mono text-xs text-muted">// agents hub</div>
  </div>

  <form
    class="flex w-full max-w-[400px] flex-col gap-[18px] rounded-[14px] border border-line bg-surface p-7"
    onsubmit={submit}
  >
    <div>
      <div class="text-lg font-bold">Sign in</div>
      <div class="mt-1 text-muted">Paste the access token of your instance</div>
    </div>

    <div class="flex flex-col gap-1.5">
      <label for="token" class="text-[13px] font-semibold">Access token</label>
      <div
        class="flex items-center rounded-lg border border-line-strong bg-canvas pr-1.5 pl-3 focus-within:border-brand"
      >
        <input
          id="token"
          name="token"
          type={isTokenShown ? "text" : "password"}
          autocomplete="current-password"
          spellcheck="false"
          required
          bind:value={token}
          aria-describedby="token-hint"
          class="h-11 min-w-0 flex-1 border-0 bg-transparent font-mono text-sm text-ink outline-none"
        />
        <button
          type="button"
          class="min-h-9 cursor-pointer border-0 bg-transparent p-2 text-xs text-muted hover:text-ink"
          aria-pressed={isTokenShown}
          onclick={() => {
            isTokenShown = !isTokenShown;
          }}
        >
          {isTokenShown ? "Hide" : "Show"}
        </button>
      </div>
    </div>

    <div id="token-hint" class="-mt-2 text-xs leading-normal text-muted">
      It is set on the core, in <code class="font-mono">SHEPOD_FRONT_TOKEN</code>.
    </div>

    {#if message !== undefined}
      <p role="alert" class="m-0 text-[13px] text-danger">{message}</p>
    {:else if isCoreUnreachable}
      <p role="alert" class="m-0 text-[13px] text-danger">
        {signInMessage(SignInResult.unreachable)}
      </p>
    {/if}

    <button
      type="submit"
      disabled={isSigningIn}
      class="cursor-pointer rounded-lg border-0 bg-brand p-[13px] text-[15px] font-semibold text-on-brand disabled:cursor-wait disabled:opacity-70"
    >
      {isSigningIn ? "Signing in…" : "Sign in"}
    </button>
  </form>

  <ThemePicker />

  <div class="font-mono text-xs text-faint">shepod · {page.url.host}</div>
</main>
