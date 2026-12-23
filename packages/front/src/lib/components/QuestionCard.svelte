<script lang="ts">
  import { onMount } from "svelte";

  import type { QuestionBlock } from "#lib/conversation-view.ts";
  import {
    answersAtOnce,
    choose,
    emptySelection,
    isComplete,
    isKeyTaken,
    optionOfKey,
  } from "#lib/question-form.ts";
  import { MILLISECONDS_PER_SECOND, remainingTime } from "#lib/remaining-time.ts";

  type Props = {
    /** The open question: another one needs another card, so that nothing chosen here stays. */
    question: QuestionBlock;
    /** Name of the agent; undefined until it is known. */
    agent: string | undefined;
    /** Sends the choices; gives why they were refused, or undefined once they are taken. Never throws. */
    onanswer: (choices: string[][]) => Promise<string | undefined>;
  };

  let { question, agent, onanswer }: Props = $props();

  const id = $props.id();

  // svelte-ignore state_referenced_locally
  let selection = $state.raw<string[][]>(emptySelection(question.questions));
  let isSending = $state(false);
  let refusal = $state<string | undefined>(undefined);
  let now = $state(Date.now());

  const isAnsweredAtOnce = $derived(answersAtOnce(question.questions));
  const hasOptions = $derived(question.questions.some((one) => one.options.length > 0));
  const canAnswer = $derived(!isSending && isComplete(selection));

  onMount(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, MILLISECONDS_PER_SECOND);
    return () => {
      clearInterval(timer);
    };
  });

  /** Sends the selection once; the card then waits for the end of the question, or for a refusal. */
  async function send(): Promise<void> {
    if (canAnswer) {
      isSending = true;
      refusal = undefined;
      refusal = await onanswer(selection);
      isSending = refusal === undefined;
    }
  }

  /** Chooses this label, and sends it when nothing else is to be chosen. */
  function pick(index: number, label: string): void {
    if (!isSending) {
      selection = choose(selection, question.questions, index, label);
      if (isAnsweredAtOnce) {
        void send();
      }
    }
  }
</script>

<svelte:window
  onkeydown={(event: KeyboardEvent) => {
    const label = optionOfKey(event, isKeyTaken(document), question.questions);
    if (label !== undefined) {
      event.preventDefault();
      pick(0, label);
    }
  }}
/>

<section
  aria-labelledby="{id}-title"
  class="mb-2.5 flex flex-col gap-3 rounded-xl border border-warning bg-warning-soft p-3"
>
  <div class="flex items-baseline gap-2.5 px-1">
    <span class="size-2 shrink-0 rounded-full bg-warning" aria-hidden="true"></span>
    <h2 id="{id}-title" class="m-0 min-w-0 flex-1 text-sm font-semibold wrap-anywhere">
      {agent ?? "The agent"} waits for your answer
    </h2>
    <!-- Hidden: a screen reader would meet another time at each visit. -->
    {#if question.endsAt !== undefined}
      <span class="shrink-0 font-mono text-xs tabular-nums" aria-hidden="true">
        {remainingTime(question.endsAt, now)}
      </span>
    {/if}
  </div>

  <!-- Scrolls by itself, so that long questions leave the title, the message bar and the messages in sight. -->
  <div class="flex max-h-[35dvh] flex-col gap-4 overflow-y-auto p-1">
    {#each question.questions as one, index (index)}
      <div role="group" aria-labelledby="{id}-question-{index}" class="flex flex-col gap-2">
        <p id="{id}-question-{index}" class="m-0 leading-normal wrap-anywhere whitespace-pre-wrap">
          {one.question}
        </p>
        {#if one.isMultiple}
          <p class="m-0 text-xs text-muted">Choose one or more.</p>
        {/if}
        {#each one.options as option, position (position)}
          {@const isChosen = selection[index]?.includes(option.label)}
          <!-- Not "disabled": a button that is would lose the focus while the answer is sent. -->
          <button
            type="button"
            aria-pressed={isAnsweredAtOnce ? undefined : isChosen}
            aria-disabled={isSending}
            onclick={() => {
              pick(index, option.label);
            }}
            class={[
              "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm text-ink aria-disabled:cursor-wait aria-disabled:opacity-70",
              { "border-warning bg-selected": isChosen },
              { "border-line-strong bg-surface hover:bg-selected": !isChosen },
            ]}
          >
            <span class="font-mono text-muted">{position + 1}</span>
            <span class="min-w-0 flex-1 wrap-anywhere">
              <span class="block font-semibold">{option.label}</span>
              {#if option.description !== ""}
                <span class="block text-[13px] text-muted">{option.description}</span>
              {/if}
            </span>
            {#if isChosen}
              <span class="text-warning" aria-hidden="true">✓</span>
            {/if}
          </button>
        {/each}
      </div>
    {/each}
  </div>

  {#if refusal !== undefined}
    <p role="alert" class="m-0 px-1 text-[13px] wrap-anywhere text-danger">{refusal}</p>
  {/if}

  {#if hasOptions && !isAnsweredAtOnce}
    <button
      type="button"
      aria-disabled={!canAnswer}
      onclick={send}
      class="min-h-11 cursor-pointer self-end rounded-lg border-0 bg-brand px-[18px] text-sm font-semibold text-on-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    >
      {isSending ? "Answering…" : "Answer"}
    </button>
  {/if}
</section>
