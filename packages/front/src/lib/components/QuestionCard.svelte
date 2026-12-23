<script lang="ts">
  import { onMount } from "svelte";

  import type { QuestionBlock } from "#lib/conversation-view.ts";
  import {
    answersAtOnce,
    choose,
    emptySelection,
    isAnsweredByChoices,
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
    onanswer: (choices: number[][]) => Promise<string | undefined>;
  };

  let { question, agent, onanswer }: Props = $props();

  const id = $props.id();

  // svelte-ignore state_referenced_locally
  let selection = $state.raw<number[][]>(emptySelection(question.questions));
  let isSending = $state(false);
  let refusal = $state<string | undefined>(undefined);
  let now = $state(Date.now());

  const isAnsweredAtOnce = $derived(answersAtOnce(question.questions));
  const hasChoices = $derived(isAnsweredByChoices(question.questions));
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

  /** Chooses the option at this position, and sends it when nothing else is to be chosen. */
  function pick(index: number, option: number): void {
    if (!isSending) {
      selection = choose(selection, question.questions, index, option);
      if (isAnsweredAtOnce) {
        void send();
      }
    }
  }
</script>

<svelte:window
  onkeydown={(event: KeyboardEvent) => {
    const option = optionOfKey(event, isKeyTaken(document), question.questions);
    if (option !== undefined) {
      event.preventDefault();
      pick(0, option);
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
        {#if hasChoices}
          {#if one.isMultiple}
            <p class="m-0 text-xs text-muted">Choose one or more.</p>
          {/if}
          {#each one.options as option, position (position)}
            {@const isChosen = selection[index]?.includes(position)}
            <!-- Not "disabled": a button that is would lose the focus while the answer is sent. -->
            <button
              type="button"
              aria-pressed={isAnsweredAtOnce ? undefined : isChosen}
              aria-disabled={isSending}
              onclick={() => {
                pick(index, position);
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
        {:else if one.options.length > 0}
          <!-- Text only: another question has no option, so the message bar is the way to answer. -->
          <ul class="m-0 flex list-disc flex-col gap-1.5 pl-5">
            {#each one.options as option, position (position)}
              <li class="wrap-anywhere">
                <span class="font-semibold">{option.label}</span>
                {#if option.description !== ""}
                  <span class="block text-[13px] text-muted">{option.description}</span>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/each}
  </div>

  {#if refusal !== undefined}
    <p role="alert" class="m-0 px-1 text-[13px] wrap-anywhere text-danger">{refusal}</p>
  {/if}

  {#if hasChoices && !isAnsweredAtOnce}
    <button
      type="button"
      aria-disabled={!canAnswer}
      onclick={send}
      class="min-h-11 cursor-pointer self-end rounded-lg border-0 bg-brand px-[18px] text-sm font-semibold text-on-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    >
      {isSending ? "Answering…" : "Send these choices"}
    </button>
  {/if}
</section>
