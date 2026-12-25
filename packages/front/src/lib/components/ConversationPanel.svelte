<script lang="ts">
  import {
    type Conversation,
    type ConversationEvent,
    type QuestionReply,
    ReplyKind,
  } from "@jbwittner/shepod-common";
  import { onMount } from "svelte";

  import { isAgentAvailable } from "#lib/agent-label.ts";
  import { answerProblem, settleAnswer } from "#lib/answer-state.ts";
  import AgentBadge from "#lib/components/AgentBadge.svelte";
  import MessageInput from "#lib/components/MessageInput.svelte";
  import QuestionCard from "#lib/components/QuestionCard.svelte";
  import TurnViewBlock from "#lib/components/TurnView.svelte";
  import { openStream, StreamStatus, type StreamStatusValue } from "#lib/conversation-stream.ts";
  import {
    announcementOf,
    applyEvent,
    type ConversationView,
    EMPTY_VIEW,
    isTurnChanged,
    openQuestion,
    runningTurn,
    TurnState,
  } from "#lib/conversation-view.ts";
  import {
    answerQuestion,
    readConversation,
    ReadStatus,
    sendMessage,
    type SendResult,
    stopTurn,
  } from "#lib/conversations.ts";
  import { followEnd, isFollowing } from "#lib/follow-scroll.ts";
  import {
    type ModelOption,
    modelOptions,
    modelWarning,
    requestedModel,
    selectedModel,
  } from "#lib/model-choice.ts";
  import {
    answerStop,
    askStop,
    NO_STOP,
    type StopState,
    StopStatus,
    stopStatusOf,
  } from "#lib/stop-state.ts";
  import { getWorkspace } from "#lib/workspace.ts";

  /** The conversation shown: another one needs another panel, so that nothing of this one stays. */
  let { id }: { id: string } = $props();

  /** An answer goes to the model that asked: there is none to choose. */
  const NO_MODELS: ModelOption[] = [];

  const workspace = getWorkspace();

  /** The view on screen; replaced as a whole, at most once per frame. */
  let view = $state.raw<ConversationView>(EMPTY_VIEW);
  let read = $state.raw<Conversation | undefined>(undefined);
  let status = $state<StreamStatusValue | undefined>(undefined);
  let isNotFound = $state(false);
  /** The model picked on this page; undefined until then, so that the recorded one shows. */
  let pickedModel = $state<string | undefined>(undefined);
  let stopState = $state.raw<StopState>(NO_STOP);
  // Svelte sets both to null when they leave the page, which an answer on its way may outlive.
  let scroller = $state<HTMLElement | null>(null);
  let stopButton = $state<HTMLButtonElement | null>(null);
  let cardHolder = $state<HTMLElement | null>(null);
  let modelField = $state<HTMLSelectElement | null>(null);

  /** The question whose answer is on its way, or taken; undefined before one and after a refusal. */
  let answeredId: string | undefined;

  /** Whether the page follows the answer, and where the last scroll left it. */
  let follows = true;
  let lastTop = 0;

  const conversation = $derived(workspace.conversations.find((one) => one.id === id) ?? read);
  const agent = $derived(workspace.agents?.find((one) => one.name === conversation?.agent));
  const chosenModel = $derived(selectedModel(pickedModel, conversation?.model, agent));
  const models = $derived(modelOptions(agent));
  const warning = $derived(modelWarning(chosenModel, conversation?.model, agent));
  const messagePlaceholder = $derived(`Write to ${conversation?.agent ?? "the agent"}…`);
  const running = $derived(runningTurn(view));
  const asked = $derived(openQuestion(view));
  const askedId = $derived(asked?.block.questionId);
  const stopStatus = $derived(stopStatusOf(stopState, running?.turnId));

  onMount(() => {
    let folded = EMPTY_VIEW;
    let frame: number | undefined;

    /**
     * Shows the events received since the last frame, and reads the lists again when a turn or a
     * question began or ended.
     */
    function show(): void {
      frame = undefined;
      const areListsStale = isTurnChanged(view, folded);
      view = folded;
      if (areListsStale) {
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

  // Tried again each time the lists are read, until the conversation is known.
  $effect(() => {
    const isListed = workspace.conversations.some((one) => one.id === id);
    if (status === StreamStatus.open && !isListed && read === undefined) {
      void readAgain();
    }
  });

  /** Reads the conversation itself, for its title and its agent: the list only holds the latest ones. */
  async function readAgain(): Promise<void> {
    const found = await readConversation(id, fetch);
    if (found.status === ReadStatus.found) {
      read = found.conversation;
    }
  }

  /** Sends what is written: the answer to the open question if there is one, or the next message. */
  async function send(text: string): Promise<string | undefined> {
    let refusal: string | undefined;
    if (asked !== undefined) {
      refusal = await answer({ kind: ReplyKind.message, text });
    } else if (conversation === undefined || workspace.agents === undefined) {
      // Its model is not known yet: the message would go to the agent's default.
      refusal = "The conversation is still loading. Try again in a moment.";
    } else {
      refusal = settle(await sendMessage(id, text, requestedModel(chosenModel), fetch));
    }
    return refusal;
  }

  /** Answers the open question, once; gives why the reply was refused, or undefined once it is taken. */
  async function answer(reply: QuestionReply): Promise<string | undefined> {
    let refusal = answerProblem(askedId, answeredId);
    if (asked !== undefined && refusal === undefined) {
      const { turnId, block } = asked;
      const { questionId } = block;
      answeredId = questionId;
      const result = await answerQuestion(id, { turnId, questionId, reply }, fetch);
      answeredId = settleAnswer(answeredId, questionId, result.ok);
      refusal = settle(result);
    }
    return refusal;
  }

  /** Shows the end of the conversation, where what was sent appears; gives why it was refused if it was. */
  function settle(result: SendResult<undefined>): string | undefined {
    let refusal: string | undefined;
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
    const stopping = askStop(stopState, turnId);
    if (stopping !== stopState) {
      stopState = stopping;
      const isAccepted = await stopTurn(id, turnId, fetch);
      stopState = answerStop(stopState, turnId, isAccepted);
    }
  }

  /** Shows the end of the conversation while the reader follows it. */
  function scrollToEnd(): void {
    followEnd(follows, scroller);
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
        onclick={() => stop(turnId)}
        class="min-h-9 cursor-pointer rounded-md border border-danger bg-transparent px-3.5 text-sm text-danger hover:bg-surface aria-disabled:cursor-wait aria-disabled:opacity-70"
      >
        {stopStatus === StopStatus.stopping ? "Stopping…" : "Stop the turn"}
      </button>
    {/if}
  </div>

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
    class="relative min-h-0 flex-1 overflow-y-auto -outline-offset-2"
  >
    <div {@attach followContent} class="mx-auto flex w-full max-w-[980px] flex-col gap-6 px-6 py-5">
      {#each view.turns as turn (turn.turnId)}
        <TurnViewBlock
          {turn}
          isQueued={turn.state === TurnState.waiting && running !== undefined}
          isAsking={turn.turnId === asked?.turnId}
          agent={conversation?.agent}
          provider={agent?.provider}
        />
      {:else}
        <p class="m-0 text-muted">Loading the conversation…</p>
      {/each}
    </div>
  </div>
  <!-- Says how the answer goes, never the answer itself, which would be read token by token. -->
  <p role="status" class="sr-only">{announcementOf(view)}</p>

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
    {#if stopStatus === StopStatus.refused}
      <p role="alert" class="m-0 pb-2.5 text-[13px] text-danger">
        The core could not stop the turn. Try again in a moment.
      </p>
    {/if}
    <div bind:this={cardHolder}>
      {#if asked !== undefined}
        {#key askedId}
          <QuestionCard
            question={asked.block}
            agent={conversation?.agent}
            onanswer={(choices: number[][]) => answer({ kind: ReplyKind.choices, choices })}
          />
        {/key}
      {/if}
    </div>
    <!-- One bar for both, so that an answer refused because it is late stays in it as a message. -->
    <MessageInput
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
      onsend={send}
    />
  </div>
{/if}
