<script lang="ts">
  import { MESSAGE_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";
  import { onDestroy, untrack } from "svelte";

  import { openStorage } from "#lib/browser-storage.ts";
  import { characterCount, messageProblem } from "#lib/conversations.ts";
  import { DraftKeeper } from "#lib/draft-keeper.ts";
  import { type DraftChoice, isSameChoice } from "#lib/draft-store.ts";
  import {
    canSend,
    type Draft,
    EMPTY_DRAFT,
    putBack,
    settleDraft,
    submitDraft,
    textToKeep,
    writeDraft,
  } from "#lib/message-draft.ts";
  import type { ModelOption } from "#lib/model-choice.ts";
  import { isSendKey } from "#lib/send-key.ts";

  type Props = {
    /** Under which its draft is kept: the id of the conversation, or NEW_CONVERSATION_DRAFT. */
    draftId: string;
    /** What is kept with the text of the draft. */
    draftChoice: DraftChoice;
    label: string;
    placeholder: string;
    /** Lines shown while the text is short. */
    rows: number;
    /** Name of the agent the message goes to; undefined until it is known. */
    agent: string | undefined;
    /** The models to choose from; no selector when empty. */
    models: ModelOption[];
    /** The value of the selected one. */
    model: string;
    onmodel: (value: string) => void;
    /** What choosing the selected model costs, shown beside the selector. */
    modelWarning?: string | undefined;
    sendLabel: string;
    sendingLabel: string;
    /** Sends the text; gives why it was refused, and the text then stays, or undefined once sent. Never throws. */
    onsend: (text: string) => Promise<string | undefined>;
    /** The text area, given to a page that puts the cursor in it. */
    field?: HTMLTextAreaElement | undefined;
    /** The selector of the model, given to a page that takes it away; null while there is none. */
    modelField?: HTMLSelectElement | null | undefined;
  };

  let {
    draftId,
    draftChoice,
    label,
    placeholder,
    rows,
    agent,
    models,
    model,
    onmodel,
    modelWarning,
    sendLabel,
    sendingLabel,
    onsend,
    field = $bindable(),
    modelField = $bindable(),
  }: Props = $props();

  const id = $props.id();

  const keeper = new DraftKeeper({
    // svelte-ignore state_referenced_locally
    id: draftId,
    storage: openStorage(() => localStorage),
    onFollow: (text) => {
      draft = writeDraft(draft, text);
    },
    onRefusal: (isRefused) => {
      isSaveRefused = isRefused;
    },
  });

  let draft = $state.raw<Draft>(writeDraft(EMPTY_DRAFT, keeper.open()?.text ?? ""));
  /** Whether the browser refused to keep the draft the last time. */
  let isSaveRefused = $state(false);
  /** The choice last kept, or the one with which the input opened. */
  // svelte-ignore state_referenced_locally
  let keptChoice = draftChoice;

  const isTooLong = $derived(draft.text.length > MESSAGE_TEXT_MAX_LENGTH);

  // An equal choice built again is not a change: saving then could bring a sent text back.
  $effect(() => {
    if (!isSameChoice(keptChoice, draftChoice)) {
      keptChoice = draftChoice;
      const text = untrack(() => textToKeep(draft));
      keeper.write({ ...draftChoice, text });
    }
  });

  onDestroy(() => {
    keeper.close();
  });

  /** Puts the text of a message taken back before the one written, and keeps both at once. */
  export function takeBack(text: string): void {
    draft = putBack(draft, text);
    keeper.saveNow({ ...draftChoice, text: textToKeep(draft) });
  }

  /** Sends the text once, however many times it is asked before the answer; clears it once sent. */
  async function send(): Promise<void> {
    const submitted = submitDraft(draft);
    if (submitted !== draft) {
      draft = submitted;
      const refusal = await onsend(submitted.text);
      // Even once the input has left the screen, as it does when a conversation starts.
      if (refusal === undefined) {
        keeper.settleSent(submitted.text);
      }
      const hasTakenBack = draft.takenBack !== "";
      draft = settleDraft(draft, refusal);
      if (hasTakenBack) {
        // It was kept with the text sent, which must not come back.
        keeper.saveNow({ ...draftChoice, text: draft.text });
      }
    }
  }
</script>

<svelte:window
  onpagehide={() => {
    keeper.flush();
  }}
  onstorage={(event: StorageEvent) => {
    keeper.forgetAfterSignOut(event);
    if (!draft.isSending) {
      keeper.follow(event);
    }
  }}
/>
<svelte:document
  onvisibilitychange={() => {
    if (document.visibilityState === "hidden") {
      keeper.flush();
    }
  }}
/>

<form
  onsubmit={(event) => {
    event.preventDefault();
    void send();
  }}
  class="flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-3 focus-within:border-mark"
>
  <!-- Read-only while it is sent, so that nothing typed meanwhile is cleared with it. -->
  <textarea
    bind:this={field}
    bind:value={
      () => draft.text,
      (text) => {
        draft = writeDraft(draft, text);
        keeper.write({ ...draftChoice, text });
      }
    }
    style:min-height="{rows}lh"
    {placeholder}
    aria-label={label}
    aria-describedby="{id}-problem"
    aria-invalid={isTooLong}
    readonly={draft.isSending}
    onkeydown={(event) => {
      if (isSendKey(event)) {
        event.preventDefault();
        void send();
      }
    }}
    class="field-sizing-content max-h-[40dvh] w-full resize-none border-0 bg-transparent px-1 text-base leading-normal text-ink outline-none placeholder:text-muted md:text-sm"
  ></textarea>

  <div id="{id}-problem" class="empty:hidden">
    {#if isTooLong}
      <p role="alert" class="m-0 text-[13px] text-danger">{messageProblem(draft.text)}</p>
    {:else if draft.refusal !== undefined}
      <p role="alert" class="m-0 text-[13px] wrap-anywhere text-danger">{draft.refusal}</p>
    {/if}
  </div>
  <!-- Apart from the alert, which would be read again with each character. -->
  {#if isTooLong}
    <p class="m-0 text-[13px] text-muted">{characterCount(draft.text)}</p>
  {/if}

  <div role="status" class="empty:hidden">
    {#if isSaveRefused && draft.text !== ""}
      <p class="m-0 text-[13px] text-warning">
        This browser does not keep drafts: this text is lost if you leave the page.
      </p>
    {/if}
  </div>

  <div class="flex items-center gap-2.5">
    {#if agent !== undefined}
      <span
        class="flex min-w-0 items-center gap-2 rounded-lg border border-line-strong bg-selected px-2.5 py-1.5 text-[13px]"
      >
        <span class="size-2 shrink-0 rounded-full bg-mark" aria-hidden="true"></span>
        <span class="truncate">{agent}</span>
      </span>
    {/if}
    {#if models.length > 0}
      <select
        bind:this={modelField}
        aria-label="Model"
        aria-describedby="{id}-model-warning"
        bind:value={() => model, onmodel}
        class="min-w-0 cursor-pointer truncate rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-xs text-ink"
      >
        {#each models as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
      <!-- A status: a description alone is not read again when the choice changes. -->
      <div id="{id}-model-warning" role="status" class="min-w-0 empty:hidden">
        {#if modelWarning !== undefined}
          <p class="m-0 text-[13px] text-warning">{modelWarning}</p>
        {/if}
      </div>
    {/if}
    <!-- Not "disabled": a button that is would lose the focus while the message is sent. -->
    <button
      type="submit"
      aria-disabled={!canSend(draft)}
      class="ml-auto min-h-11 cursor-pointer rounded-lg border-0 bg-brand px-[18px] text-sm font-semibold text-on-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    >
      {draft.isSending ? sendingLabel : sendLabel}
    </button>
  </div>
</form>
