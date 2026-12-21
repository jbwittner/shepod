<script lang="ts">
  import type { Conversation, ConversationEvent } from "@jbwittner/shepod-common";
  import { onMount } from "svelte";

  import AgentBadge from "#lib/components/AgentBadge.svelte";
  import MessageInput from "#lib/components/MessageInput.svelte";
  import TurnViewBlock from "#lib/components/TurnView.svelte";
  import { openStream, StreamStatus, type StreamStatusValue } from "#lib/conversation-stream.ts";
  import {
    applyEvent,
    type ConversationView,
    EMPTY_VIEW,
    runningTurn,
    TurnState,
  } from "#lib/conversation-view.ts";
  import { readConversation, ReadStatus, sendMessage, stopTurn } from "#lib/conversations.ts";
  import { isFollowing } from "#lib/follow-scroll.ts";
  import { getWorkspace } from "#lib/workspace.ts";

  /** The conversation shown: another one needs another panel, so that nothing of this one stays. */
  let { id }: { id: string } = $props();

  const workspace = getWorkspace();

  /** The view on screen; replaced as a whole, at most once per frame. */
  let view = $state.raw<ConversationView>(EMPTY_VIEW);
  let read = $state.raw<Conversation | undefined>(undefined);
  let status = $state<StreamStatusValue | undefined>(undefined);
  let isNotFound = $state(false);
  let stoppingTurnId = $state<string | undefined>(undefined);
  let unstoppedTurnId = $state<string | undefined>(undefined);
  let scroller = $state<HTMLElement | undefined>(undefined);
  let stopButton = $state<HTMLButtonElement | undefined>(undefined);

  /** Whether the page follows the answer, and where the last scroll left it. */
  let follows = true;
  let lastTop = 0;

  const conversation = $derived(workspace.conversations.find((one) => one.id === id) ?? read);
  const running = $derived(runningTurn(view));
  const announcement = $derived.by(() => {
    let text = "";
    const last = view.turns.findLast((turn) => turn.state !== TurnState.waiting);
    if (last?.state === TurnState.running) {
      text = "The agent is answering.";
    } else if (last?.state === TurnState.completed) {
      text = "The answer is complete.";
    } else if (last?.state === TurnState.stopped) {
      text = "The turn is stopped.";
    } else if (last?.state === TurnState.failed) {
      text = `The turn failed: ${last.error ?? ""}`;
    }
    return text;
  });

  onMount(() => {
    let folded = EMPTY_VIEW;
    let frame: number | undefined;

    /** Shows the events received since the last frame, and reads the lists again when a turn began or ended. */
    function show(): void {
      frame = undefined;
      const isTurnChanged = runningTurn(view)?.turnId !== runningTurn(folded)?.turnId;
      view = folded;
      if (isTurnChanged) {
        void workspace.refresh();
      }
    }

    /** Adds this event to the view, which a replay from the first event leaves as it is. */
    function receive(event: ConversationEvent): void {
      folded = applyEvent(folded, event);
      if (folded !== view && frame === undefined) {
        frame = requestAnimationFrame(show);
      }
    }

    const closeStream = openStream(id, {
      createSource: (path) => new EventSource(path),
      fetcher: fetch,
      onEvent: receive,
      onStatus: (next) => {
        const isNews = next !== status;
        status = next;
        if (isNews) {
          // The core went away or came back: the header and the sidebar say so too.
          void workspace.refresh();
        }
        if (next === StreamStatus.open && conversation === undefined) {
          void readAgain();
        }
      },
      onSignedOut: () => {
        void workspace.leave();
      },
      onNotFound: () => {
        isNotFound = true;
      },
    });
    return () => {
      closeStream();
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  });

  /** Reads the conversation itself, for its title and its agent: the list only holds the latest ones. */
  async function readAgain(): Promise<void> {
    const answer = await readConversation(id, fetch);
    if (answer.status === ReadStatus.found) {
      read = answer.conversation;
    }
  }

  /** Sends this message, and shows the end of the conversation, where it will appear. */
  async function send(text: string): Promise<string | undefined> {
    let refusal: string | undefined;
    const result = await sendMessage(id, text, fetch);
    if (result.ok) {
      follows = true;
      scrollToEnd();
      void workspace.refresh();
    } else {
      refusal = result.message;
    }
    return refusal;
  }

  /** Stops this turn, once; the button says so until the turn ends, or that the core did not accept. */
  async function stop(turnId: string): Promise<void> {
    if (stoppingTurnId !== turnId) {
      stoppingTurnId = turnId;
      unstoppedTurnId = undefined;
      const isAccepted = await stopTurn(id, turnId, fetch);
      if (!isAccepted) {
        stoppingTurnId = undefined;
        unstoppedTurnId = turnId;
      }
    }
  }

  /** Shows the end of the conversation while the reader follows it. */
  function scrollToEnd(): void {
    if (follows && scroller !== undefined) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }

  /** Follows the answer as it grows, and when the room left to it changes. */
  function followContent(content: HTMLElement): () => void {
    const observer = new ResizeObserver(scrollToEnd);
    observer.observe(content);
    if (scroller !== undefined) {
      observer.observe(scroller);
    }
    return () => {
      observer.disconnect();
    };
  }

  // The stop button goes away with the turn: a keyboard left on it would be sent back to the top.
  $effect.pre(() => {
    const isFocusLost =
      running === undefined && stopButton !== undefined && document.activeElement === stopButton;
    if (isFocusLost) {
      scroller?.focus({ preventScroll: true });
    }
  });
</script>

<svelte:head>
  <title>{conversation?.title ?? "Conversation"} · shepod</title>
</svelte:head>

{#if isNotFound}
  <div class="p-6">
    <h1 class="m-0 text-[19px] font-bold">Conversation not found</h1>
    <p class="text-muted">The core knows no conversation at this address.</p>
  </div>
{:else}
  <div class="flex min-h-[60px] flex-wrap items-center gap-3.5 border-b border-line px-6 py-3">
    {#if conversation !== undefined}
      <AgentBadge name={conversation.agent} isAvailable size={26} />
    {/if}
    <h1 class="m-0 min-w-0 flex-1 text-[19px] font-bold wrap-anywhere">
      {conversation?.title ?? "Conversation"}
    </h1>
    {#if running !== undefined}
      {@const turnId = running.turnId}
      <button
        bind:this={stopButton}
        type="button"
        aria-disabled={stoppingTurnId === turnId}
        onclick={() => stop(turnId)}
        class="min-h-9 cursor-pointer rounded-md border border-danger bg-transparent px-3.5 text-sm text-danger hover:bg-surface aria-disabled:cursor-wait aria-disabled:opacity-70"
      >
        {stoppingTurnId === turnId ? "Stopping…" : "Stop the turn"}
      </button>
    {/if}
  </div>

  <!-- Focusable, so that the keyboard scrolls it in every browser. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={scroller}
    role="region"
    aria-label="Messages"
    tabindex="0"
    onscroll={(event) => {
      follows = isFollowing(follows, lastTop, event.currentTarget);
      lastTop = event.currentTarget.scrollTop;
    }}
    class="min-h-0 flex-1 overflow-y-auto -outline-offset-2"
  >
    <div {@attach followContent} class="mx-auto flex w-full max-w-[980px] flex-col gap-6 px-6 py-5">
      {#each view.turns as turn (turn.turnId)}
        <TurnViewBlock
          {turn}
          isQueued={turn.state === TurnState.waiting && running !== undefined}
          agent={conversation?.agent}
        />
      {:else}
        <p class="m-0 text-muted">Loading the conversation…</p>
      {/each}
    </div>
  </div>
  <!-- Says how the answer goes, never the answer itself, which would be read token by token. -->
  <p role="status" class="sr-only">{announcement}</p>

  <div class="mx-auto w-full max-w-[980px] px-6 pb-5">
    <div role="status" class="empty:hidden">
      {#if status === StreamStatus.reconnecting}
        <p class="m-0 pb-2.5 text-[13px] text-warning">
          Connection to the core lost, reconnecting…
        </p>
      {:else if status === StreamStatus.unreadable}
        <p class="m-0 pb-2.5 text-[13px] text-warning">
          This page cannot read the rest of this conversation. Reload it to get its latest version.
        </p>
      {/if}
    </div>
    {#if running !== undefined && unstoppedTurnId === running.turnId}
      <p role="alert" class="m-0 pb-2.5 text-[13px] text-danger">
        The core could not stop the turn. Try again in a moment.
      </p>
    {/if}
    <MessageInput
      label="Message"
      placeholder="Write to {conversation?.agent ?? 'the agent'}…"
      rows={1}
      agent={conversation?.agent}
      sendLabel="Send"
      sendingLabel="Sending…"
      onsend={send}
    />
  </div>
{/if}
