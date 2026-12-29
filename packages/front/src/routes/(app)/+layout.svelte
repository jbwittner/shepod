<script lang="ts">
  import { onMount } from "svelte";
  import { MediaQuery } from "svelte/reactivity";

  import { carriesFiles } from "#lib/attachments.ts";
  import { openStorage } from "#lib/browser-storage.ts";
  import AccountControls from "#lib/components/AccountControls.svelte";
  import AppHeader from "#lib/components/AppHeader.svelte";
  import Sidebar from "#lib/components/Sidebar.svelte";
  import UpdateNotice from "#lib/components/UpdateNotice.svelte";
  import { countWaiting, menuLabel } from "#lib/conversations.ts";
  import { pruneDrafts } from "#lib/draft-store.ts";
  import { draftUploads } from "#lib/draft-uploads.ts";
  import { describeQuotas } from "#lib/quotas.ts";
  import { keepReturnPath } from "#lib/return-path.ts";
  import { FrontPath, SessionStatus } from "#lib/session.ts";
  import { VisiblePoller } from "#lib/visible-poller.ts";
  import { setWorkspace } from "#lib/workspace.ts";
  import {
    staleNotice,
    UNREAD_LISTS,
    type WorkspaceLists,
    WorkspaceReader,
  } from "#lib/workspace-reader.ts";
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page, updated } from "$app/state";

  import type { LayoutProps } from "./$types";

  let { children, data }: LayoutProps = $props();

  // Before the pages are created: a draft must not be on screen, then removed underneath.
  pruneDrafts(
    openStorage(() => localStorage),
    Date.now(),
  );

  /** The sidebar stays beside the page from this width, and opens from a button below it. */
  const isWide = new MediaQuery("min-width: 768px");

  let lists = $state.raw<WorkspaceLists>(UNREAD_LISTS);
  /** When the lists were last given, even without anything new: the quotas say how old they are. */
  let now = $state(Date.now());
  /** Null while the sidebar is beside the page. */
  let menu = $state<HTMLDialogElement | null>(null);
  let isMenuOpen = $state(false);

  /** The page has several tabs, each at its own address. */
  const isInConfiguration = $derived(page.url.pathname.startsWith(resolve("/(app)/configuration")));

  /** The closed sidebar hides the conversations that wait for an answer: its button tells of them. */
  const waitingCount = $derived(countWaiting(lists.conversations));

  const gauges = $derived(describeQuotas(lists.quotas, now));

  /** Why the lists may be old; nothing once the page itself is, since only a reload helps then. */
  const listsNotice = $derived.by(() => {
    let notice: string | undefined;
    if (!updated.current) {
      notice = staleNotice(lists);
    }
    return notice;
  });

  const actorName = $derived.by(() => {
    let name: string | undefined;
    if (data.session.status === SessionStatus.signedIn) {
      name = data.session.actor.name;
    }
    return name;
  });

  /** Goes to the sign-in page, and keeps the path of this one to come back to it. */
  async function leave(): Promise<void> {
    // The root load only sees the sign-in page then, not the page that is left.
    keepReturnPath(
      openStorage(() => sessionStorage),
      page.url.pathname,
    );
    await goto(resolve(FrontPath.login), { refreshAll: true });
  }

  const reader = new WorkspaceReader({
    fetcher: fetch,
    onRead: (next) => {
      lists = next;
      now = Date.now();
    },
    onSignedOut: leave,
  });

  setWorkspace({
    get agents() {
      return lists.agents;
    },
    get conversations() {
      return lists.conversations;
    },
    refresh: () => reader.refresh(),
    leave,
  });

  const poller = new VisiblePoller(document, () => reader.refresh());

  /** Says that the sidebar is closed when a wider window takes its dialog away, without a close event. */
  function followMenu(): () => void {
    return () => {
      isMenuOpen = false;
    };
  }

  /** Keeps the browser from opening a file dropped beside a message, which would lose the page. */
  function refuseFiles(event: DragEvent): void {
    const isTaken = event.defaultPrevented;
    if (!isTaken && carriesFiles(event.dataTransfer) && event.dataTransfer !== null) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
    }
  }

  onMount(() => poller.start());

  afterNavigate(() => {
    menu?.close();
    void reader.refresh();
  });
</script>

<svelte:window
  onfocus={() => {
    poller.refresh();
  }}
  onbeforeunload={(event: BeforeUnloadEvent) => {
    // The browser then asks: a file on its way, for any conversation, would be lost.
    if (draftUploads.areRunning()) {
      event.preventDefault();
    }
  }}
  ondragover={refuseFiles}
  ondrop={refuseFiles}
/>

{#snippet account()}
  <a
    href={resolve("/(app)/configuration")}
    aria-current={isInConfiguration ? "page" : undefined}
    class="rounded-md px-2.5 py-2 text-[13px] text-muted no-underline hover:text-ink aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-ink"
  >
    Configuration
  </a>
  <AccountControls core={lists.core} {actorName} />
{/snippet}

{#snippet menuButton()}
  {#if !isWide.current}
    <button
      type="button"
      aria-label={menuLabel(waitingCount)}
      aria-haspopup="dialog"
      aria-expanded={isMenuOpen}
      onclick={() => {
        menu?.showModal();
        isMenuOpen = true;
      }}
      class="relative grid size-11 cursor-pointer place-items-center rounded-lg border border-line-strong bg-transparent text-ink hover:bg-surface"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" class="stroke-current" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" stroke-width="2" stroke-linecap="round" />
      </svg>
      {#if waitingCount > 0}
        <span
          class="absolute -top-1 -right-1 size-3 rounded-full bg-warning ring-2 ring-canvas"
          aria-hidden="true"
        ></span>
      {/if}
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
  {#if updated.current}
    <UpdateNotice />
  {/if}

  <div class="flex min-h-0 flex-1">
    {#if isWide.current}
      <aside class="flex w-[280px] shrink-0 flex-col border-r border-line">
        <Sidebar
          agents={lists.agents}
          conversations={lists.conversations}
          {gauges}
          notice={listsNotice}
        />
      </aside>
    {:else}
      <!-- A modal dialog: the browser closes it with Escape, and gives the focus back to its button. -->
      <dialog
        bind:this={menu}
        {@attach followMenu}
        aria-label="Conversations"
        onclose={() => {
          isMenuOpen = false;
        }}
        onclick={(event) => {
          if (event.target === event.currentTarget) {
            event.currentTarget.close();
          }
        }}
        class="m-0 h-dvh max-h-none w-[min(320px,85vw)] max-w-none border-0 border-r border-line bg-canvas p-0 text-ink backdrop:bg-black/50"
      >
        <div class="flex h-full flex-col">
          <Sidebar
            agents={lists.agents}
            conversations={lists.conversations}
            {gauges}
            notice={listsNotice}
          />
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
