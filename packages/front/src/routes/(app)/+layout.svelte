<script lang="ts">
  import type { AgentSummary, Conversation } from "@jbwittner/shepod-common";
  import { onMount } from "svelte";
  import { MediaQuery } from "svelte/reactivity";

  import { readAgents } from "#lib/agents.ts";
  import AccountControls from "#lib/components/AccountControls.svelte";
  import AppHeader from "#lib/components/AppHeader.svelte";
  import Sidebar from "#lib/components/Sidebar.svelte";
  import { readConversations } from "#lib/conversations.ts";
  import { CoreState, type CoreStateValue, readCoreState } from "#lib/core-state.ts";
  import { FrontPath, readSession, SessionStatus } from "#lib/session.ts";
  import { setWorkspace } from "#lib/workspace.ts";
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";

  import type { LayoutProps } from "./$types";

  let { children, data }: LayoutProps = $props();

  /** Delay between two reads of the lists while the page is visible: they have no stream yet. */
  const REFRESH_INTERVAL_MS = 10_000;

  /** The sidebar stays beside the page from this width, and opens from a button below it. */
  const isWide = new MediaQuery("min-width: 768px");

  let agents = $state.raw<AgentSummary[] | undefined>(undefined);
  let conversations = $state.raw<Conversation[]>([]);
  let core = $state<CoreStateValue>(CoreState.checking);
  let menu = $state<HTMLDialogElement | undefined>(undefined);
  let isMenuOpen = $state(false);

  /** Numbers of the last read asked for, and of the last one shown. */
  let askedRead = 0;
  let shownRead = 0;

  const actorName = $derived.by(() => {
    let name: string | undefined;
    if (data.session.status === SessionStatus.signedIn) {
      name = data.session.actor.name;
    }
    return name;
  });

  /**
   * Reads the core's state and both lists again; a list the core does not give stays as it was, and
   * an ended session leads to the sign-in page. An answer older than the one shown is dropped.
   */
  async function refresh(): Promise<void> {
    askedRead += 1;
    const number = askedRead;
    const [nextCore, nextAgents, nextConversations] = await Promise.all([
      readCoreState(fetch),
      readAgents(fetch),
      readConversations(fetch),
    ]);
    if (number > shownRead) {
      shownRead = number;
      core = nextCore;
      agents = nextAgents ?? agents;
      conversations = nextConversations ?? conversations;
    }
    if (nextAgents === undefined || nextConversations === undefined) {
      const session = await readSession(fetch);
      if (session.status === SessionStatus.signedOut) {
        await leave();
      }
    }
  }

  /** Goes to the sign-in page. */
  async function leave(): Promise<void> {
    await goto(resolve(FrontPath.login), { refreshAll: true });
  }

  setWorkspace({
    get agents() {
      return agents;
    },
    get conversations() {
      return conversations;
    },
    refresh,
    leave,
  });

  /** Reads the lists again unless nobody sees the page. */
  function refreshIfVisible(): void {
    if (document.visibilityState === "visible") {
      void refresh();
    }
  }

  onMount(() => {
    const timer = setInterval(refreshIfVisible, REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  });

  afterNavigate(() => {
    menu?.close();
    void refresh();
  });
</script>

<svelte:window onfocus={refreshIfVisible} />

{#snippet account()}
  <AccountControls {core} {actorName} />
{/snippet}

{#snippet menuButton()}
  {#if !isWide.current}
    <button
      type="button"
      aria-label="Conversations"
      aria-haspopup="dialog"
      aria-expanded={isMenuOpen}
      onclick={() => {
        menu?.showModal();
        isMenuOpen = true;
      }}
      class="grid size-11 cursor-pointer place-items-center rounded-lg border border-line-strong bg-transparent text-ink hover:bg-surface"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" class="stroke-current" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" stroke-width="2" stroke-linecap="round" />
      </svg>
    </button>
  {/if}
{/snippet}

<div class="flex h-dvh flex-col">
  <a
    href="#content"
    class="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-surface focus:p-3"
  >
    Skip to the content
  </a>
  <AppHeader before={menuButton}>
    {#if isWide.current}
      {@render account()}
    {/if}
  </AppHeader>

  <div class="flex min-h-0 flex-1">
    {#if isWide.current}
      <aside class="flex w-[280px] shrink-0 flex-col border-r border-line">
        <Sidebar {agents} {conversations} />
      </aside>
    {:else}
      <!-- A modal dialog: the browser closes it with Escape, and gives the focus back to its button. -->
      <dialog
        bind:this={menu}
        aria-label="Conversations"
        onclose={() => {
          isMenuOpen = false;
        }}
        onclick={(event) => {
          if (event.target === menu) {
            menu.close();
          }
        }}
        class="m-0 h-dvh max-h-none w-[min(320px,85vw)] max-w-none border-0 border-r border-line bg-canvas p-0 text-ink backdrop:bg-black/50"
      >
        <div class="flex h-full flex-col">
          <Sidebar {agents} {conversations} />
          <div class="flex flex-col gap-3 border-t border-line p-4">
            {@render account()}
            <button
              type="button"
              class="min-h-11 cursor-pointer rounded-lg border border-line-strong bg-transparent text-ink hover:bg-surface"
              onclick={() => menu?.close()}
            >
              Close
            </button>
          </div>
        </div>
      </dialog>
    {/if}

    <main id="content" tabindex="-1" class="flex min-w-0 flex-1 flex-col outline-none">
      {@render children()}
    </main>
  </div>
</div>
