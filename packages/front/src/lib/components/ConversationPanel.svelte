<script lang="ts">
  import { type Attachment, ReplyKind } from "@jbwittner/shepod-common";
  import { onMount, tick } from "svelte";

  import { isAgentAvailable } from "#lib/agent-label.ts";
  import type { NamedFile } from "#lib/attachments.ts";
  import { openStorage } from "#lib/browser-storage.ts";
  import AgentBadge from "#lib/components/AgentBadge.svelte";
  import ChangesPanel from "#lib/components/ChangesPanel.svelte";
  import DeleteDialog from "#lib/components/DeleteDialog.svelte";
  import FileDropZone from "#lib/components/FileDropZone.svelte";
  import MessageInput from "#lib/components/MessageInput.svelte";
  import QuestionCard from "#lib/components/QuestionCard.svelte";
  import TurnViewBlock from "#lib/components/TurnView.svelte";
  import { StreamStatus } from "#lib/conversation-stream.ts";
  import {
    announcementOf,
    openQuestion,
    runningTurn,
    shownTurns,
    TurnState,
  } from "#lib/conversation-view.ts";
  import type { DraftMessage } from "#lib/draft-message.ts";
  import { clearDraft, readDraft } from "#lib/draft-store.ts";
  import { followEnd, isFollowing } from "#lib/follow-scroll.ts";
  import {
    type ModelOption,
    modelOptions,
    modelWarning,
    selectedModel,
  } from "#lib/model-choice.ts";
  import {
    type ConversationPage,
    OpenConversation,
    shownConversation,
    UNREAD_PAGE,
  } from "#lib/open-conversation.ts";
  import { openInputs } from "#lib/open-inputs.ts";
  import { pendingCancels } from "#lib/pending-cancels.ts";
  import { StopStatus, stopStatusOf } from "#lib/stop-state.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";

  /** The conversation shown: another one needs another panel, so that nothing of this one stays. */
  let { id }: { id: string } = $props();

  /** Kept apart: once this conversation is left, the property already names the next one. */
  // svelte-ignore state_referenced_locally
  const openedId = id;

  /** An answer goes to the model that asked: there is none to choose. */
  const NO_MODELS: ModelOption[] = [];

  const workspace = getWorkspace();
  const storage = openStorage(() => localStorage);

  /** What is on screen: a class cannot be followed by Svelte, so it gives a new page each time. */
  let shown = $state.raw<ConversationPage>(UNREAD_PAGE);
  /** The model picked on this page or kept with its draft; undefined until then: the recorded one shows. */
  // svelte-ignore state_referenced_locally
  let pickedModel = $state<string | undefined>(readDraft(storage, id)?.model);
  /** Whether the changes of the agent are shown over the messages, which stay as they were. */
  let isShowingChanges = $state(false);
  // Svelte sets both to null when they leave the page, which an answer on its way may outlive.
  let scroller = $state<HTMLElement | null>(null);
  let deleteDialog = $state<{ open: () => void } | null>(null);
  let stopButton = $state<HTMLButtonElement | null>(null);
  let cardHolder = $state<HTMLElement | null>(null);
  let modelField = $state<HTMLSelectElement | null>(null);
  let messageInput = $state<{
    takeBack: (message: DraftMessage) => void;
    attachFiles: (files: NamedFile[]) => void;
  } | null>(null);
  let messageField = $state<HTMLTextAreaElement | undefined>();

  /** Whether the page follows the answer, and where the last scroll left it. */
  let follows = true;
  let lastTop = 0;

  const opened = new OpenConversation({
    id: openedId,
    fetcher: fetch,
    createSource: (path) => new EventSource(path),
    requestFrame: (show) => requestAnimationFrame(show),
    cancelFrame: (frame) => {
      cancelAnimationFrame(frame);
    },
    workspace,
    cancels: pendingCancels,
    onChange: (next) => {
      shown = next;
    },
    onTaken: () => {
      follows = true;
      scrollToEnd();
    },
    onTakenBack: (message, isFromStop) => {
      openInputs.giveBack(storage, openedId, message, isFromStop);
    },
  });

  const view = $derived(shown.view);
  const conversation = $derived(shownConversation(id, workspace.conversations, shown.read));
  const agent = $derived(workspace.agents?.find((one) => one.name === conversation?.agent));
  const chosenModel = $derived(selectedModel(pickedModel, conversation?.model, agent));
  const models = $derived(modelOptions(agent));
  const warning = $derived(modelWarning(chosenModel, conversation?.model, agent));
  const messagePlaceholder = $derived(`Write to ${conversation?.agent ?? "the agent"}…`);
  const turns = $derived(shownTurns(view));
  const running = $derived(runningTurn(view));
  const asked = $derived(openQuestion(view));
  const askedId = $derived(asked?.block.questionId);
  const stopStatus = $derived(stopStatusOf(shown.stopState, running?.turnId));

  onMount(() => opened.follow());
  onMount(() => openInputs.open(openedId, takeBack));

  /** Puts this message back in the input, with the keyboard unless a stop did it or the user has gone elsewhere. */
  function takeBack(message: DraftMessage, isFromStop: boolean): void {
    const focused = document.activeElement;
    const isStillHere = focused === document.body || scroller?.contains(focused) === true;
    messageInput?.takeBack(message);
    if (isStillHere && !isFromStop) {
      messageField?.focus();
    }
  }

  // Tried again each time the lists are read, until the conversation is known: this effect follows
  // them because readUnlisted looks at them first.
  $effect(() => {
    void opened.readUnlisted();
  });

  /** Removes the draft of a conversation that does not exist, once the input has left and saved it. */
  async function forgetDraft(): Promise<void> {
    await tick();
    clearDraft(storage, openedId);
  }

  $effect(() => {
    if (shown.isNotFound) {
      void forgetDraft();
    }
  });

  /** Leaves a conversation that was just deleted: its page would only say that it is not found. */
  async function leaveDeleted(): Promise<void> {
    await goto(resolve("/(app)"));
    await forgetDraft();
  }

  /** Shows the end of the conversation while the reader follows it. */
  function scrollToEnd(): void {
    followEnd(follows, scroller);
  }

  /** Leaves the end while the user reads a command, which would move; follows it again if closing gets there. */
  async function keepCommandInPlace(isOpen: boolean): Promise<void> {
    if (isOpen) {
      follows = false;
    } else {
      await tick();
      if (scroller !== null) {
        follows = isFollowing(follows, lastTop, scroller);
      }
    }
  }

  /** Follows the answer as it grows, and when the room left to it changes. */
  function followContent(content: HTMLElement): () => void {
    const observer = new ResizeObserver(scrollToEnd);
    observer.observe(content);
    if (scroller !== null) {
      observer.observe(scroller);
    }
    return () => {
      observer.disconnect();
    };
  }

  // The stop button goes away with the turn: a keyboard left on it would be sent back to the top.
  $effect.pre(() => {
    const isFocusLost =
      running === undefined && stopButton !== null && document.activeElement === stopButton;
    if (isFocusLost) {
      scroller?.focus({ preventScroll: true });
    }
  });

  // So does the selector of the model when a question comes: an answer has no model to choose.
  $effect.pre(() => {
    const isFocusLost =
      askedId !== undefined && modelField !== null && document.activeElement === modelField;
    if (isFocusLost) {
      scroller?.focus({ preventScroll: true });
    }
  });

  /** Keeps the keyboard in the messages when the button that has it goes away with the next change. */
  async function keepFocusInMessages(): Promise<void> {
    const wasInMessages = scroller?.contains(document.activeElement) === true;
    await tick();
    if (wasInMessages && document.activeElement === document.body) {
      scroller?.focus({ preventScroll: true });
    }
  }

  /** What decides which buttons the waiting messages have: it changes with them, not with an answer. */
  const waitingButtons = $derived.by(() => {
    const waiting = turns.filter((turn) => turn.state === TurnState.waiting);
    return [askedId, ...waiting.map((turn) => turn.turnId)].join();
  });
  let shownButtons = "";

  // So do the buttons of a message once it starts or is cancelled, and "Edit" when a question comes.
  $effect.pre(() => {
    const areButtonsChanging = waitingButtons !== shownButtons;
    shownButtons = waitingButtons;
    if (areButtonsChanging) {
      void keepFocusInMessages();
    }
  });

  /** The question whose card is on screen. */
  let shownId: string | undefined;

  // So does the card with its question, even when another one follows.
  $effect.pre(() => {
    const isCardLeaving = shownId !== undefined && shownId !== askedId;
    shownId = askedId;
    if (isCardLeaving && cardHolder?.contains(document.activeElement) === true) {
      scroller?.focus({ preventScroll: true });
    }
  });
</script>

{#snippet viewTab(label: string, showsChanges: boolean)}
  <button
    type="button"
    aria-pressed={isShowingChanges === showsChanges}
    onclick={() => {
      isShowingChanges = showsChanges;
    }}
    class="-mb-px min-h-9 cursor-pointer border-0 border-b-2 border-transparent bg-transparent px-0 text-sm text-muted hover:text-ink aria-pressed:border-mark aria-pressed:font-semibold aria-pressed:text-ink"
  >
    {label}
  </button>
{/snippet}

<svelte:head>
  <title>{conversation?.title ?? "Conversation"} · shepod</title>
</svelte:head>

{#if shown.isNotFound}
  <div class="p-6">
    <h1 class="m-0 text-[19px] font-bold">Conversation not found</h1>
    <p class="text-muted">The core knows no conversation at this address.</p>
  </div>
{:else}
  <FileDropZone
    canDrop={asked === undefined}
    ondrop={(files: NamedFile[]) => messageInput?.attachFiles(files)}
  >
    <div class="flex min-h-[60px] flex-wrap items-center gap-3.5 border-b border-line px-6 py-3">
      {#if conversation !== undefined}
        {@const isAvailable = isAgentAvailable(workspace.agents ?? [], conversation.agent)}
        <AgentBadge name={conversation.agent} {isAvailable} size={26} />
      {/if}
      <h1 class="m-0 min-w-0 flex-1 text-[19px] font-bold wrap-anywhere">
        {conversation?.title ?? "Conversation"}
      </h1>
      {#if running !== undefined}
        {@const turnId = running.turnId}
        <button
          bind:this={stopButton}
          type="button"
          aria-disabled={stopStatus === StopStatus.stopping}
          onclick={() => opened.stop(turnId)}
          class="min-h-9 cursor-pointer rounded-md border border-danger bg-transparent px-3.5 text-sm text-danger hover:bg-surface aria-disabled:cursor-wait aria-disabled:opacity-70"
        >
          {stopStatus === StopStatus.stopping ? "Stopping…" : "Stop the turn"}
        </button>
      {/if}
      {#if conversation !== undefined}
        <button
          type="button"
          onclick={() => deleteDialog?.open()}
          class="min-h-9 cursor-pointer rounded-md border border-line-strong bg-transparent px-3.5 text-sm text-ink hover:bg-surface"
        >
          Delete…
        </button>
      {/if}
    </div>

    <div role="group" aria-label="View" class="flex gap-5 border-b border-line px-6">
      {@render viewTab("Conversation", false)}
      {@render viewTab("Changes", true)}
    </div>

    <div class="relative flex min-h-0 flex-1 flex-col">
      <!-- Focusable, so that the keyboard scrolls it in every browser. -->
      <!-- Relative, so that the hidden sr-only texts scroll in it instead of making the page longer. -->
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
        class={[
          "relative min-h-0 flex-1 overflow-y-auto -outline-offset-2",
          // Not removed: the messages keep their place, and what the user opened in them.
          { invisible: isShowingChanges },
        ]}
      >
        <div
          {@attach followContent}
          class="mx-auto flex w-full max-w-[980px] flex-col gap-6 px-6 py-5"
        >
          {#each turns as turn (turn.turnId)}
            <TurnViewBlock
              conversationId={id}
              oncommandtoggle={keepCommandInPlace}
              {turn}
              isQueued={turn.state === TurnState.waiting && running !== undefined}
              isAsking={turn.turnId === asked?.turnId}
              canEdit={asked === undefined}
              cancel={shown.cancels.find((one) => one.turnId === turn.turnId)}
              onedit={() => opened.edit(turn.turnId)}
              onremove={() => opened.cancel(turn.turnId)}
              agent={conversation?.agent}
              provider={agent?.provider}
            />
          {:else}
            <p class="m-0 text-muted">
              {#if view.turns.length > 0}
                No message is left in this conversation.
              {:else}
                Loading the conversation…
              {/if}
            </p>
          {/each}
        </div>
      </div>
      {#if isShowingChanges}
        <div class="absolute inset-0 overflow-y-auto">
          <ChangesPanel conversationId={id} />
        </div>
      {/if}
    </div>
    <!-- Says how the answer goes, never the answer itself, which would be read token by token. -->
    <p role="status" class="sr-only">{announcementOf(view)}</p>

    <div class="mx-auto w-full max-w-[980px] px-6 pb-5">
      <div role="status" class="empty:hidden">
        {#if shown.status === StreamStatus.reconnecting}
          <p class="m-0 pb-2.5 text-[13px] text-warning">
            Connection to the core lost, reconnecting…
          </p>
        {:else if shown.status === StreamStatus.unreadable}
          <p class="m-0 pb-2.5 text-[13px] text-warning">
            This page cannot read the rest of this conversation. Reload it to get its latest
            version.
          </p>
        {/if}
      </div>
      {#if stopStatus === StopStatus.refused}
        <p role="alert" class="m-0 pb-2.5 text-[13px] text-danger">
          The core could not stop the turn. Try again in a moment.
        </p>
      {/if}
      {#if shown.cancelRefusal !== undefined}
        <p role="alert" class="m-0 pb-2.5 text-[13px] wrap-anywhere text-danger">
          {shown.cancelRefusal}
        </p>
      {/if}
      <div bind:this={cardHolder}>
        {#if asked !== undefined}
          {#key askedId}
            <QuestionCard
              question={asked.block}
              agent={conversation?.agent}
              onanswer={(choices: number[][]) =>
                opened.answer({ kind: ReplyKind.choices, choices })}
            />
          {/key}
        {/if}
      </div>
      <!-- One bar for both, so that an answer refused because it is late stays in it as a message. -->
      <MessageInput
        bind:this={messageInput}
        bind:field={messageField}
        draftId={id}
        draftChoice={{ model: pickedModel }}
        label={asked === undefined ? "Message" : "Your answer"}
        placeholder={asked === undefined ? messagePlaceholder : "…or answer in your own words"}
        rows={1}
        agent={conversation?.agent}
        models={asked === undefined ? models : NO_MODELS}
        model={chosenModel}
        onmodel={(value: string) => {
          pickedModel = value;
        }}
        bind:modelField
        modelWarning={warning}
        sendLabel={asked === undefined ? "Send" : "Answer"}
        sendingLabel={asked === undefined ? "Sending…" : "Answering…"}
        canAttach={asked === undefined}
        onsend={(text: string, attachments: Attachment[]) =>
          opened.send(text, chosenModel, attachments)}
      />
    </div>
  </FileDropZone>
{/if}

<!-- Outside of the page above: the core may say that the conversation is gone before its deletion is answered. -->
<DeleteDialog
  bind:this={deleteDialog}
  conversationId={openedId}
  title={conversation?.title ?? "Conversation"}
  isWorking={running !== undefined}
  ondeleted={() => void leaveDeleted()}
/>
