<script lang="ts">
  import { type Attachment, MESSAGE_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";
  import { onDestroy, onMount, untrack } from "svelte";

  import { isUploading, type Upload } from "#lib/attachment-uploads.ts";
  import {
    attachmentsProblem,
    missingAttachments,
    type NamedFile,
    namedFiles,
    pastedFiles,
    removeAttachment,
  } from "#lib/attachments.ts";
  import { openStorage } from "#lib/browser-storage.ts";
  import MessageFiles from "#lib/components/MessageFiles.svelte";
  import { characterCount, messageProblem } from "#lib/conversations.ts";
  import { DraftKeeper } from "#lib/draft-keeper.ts";
  import { type DraftMessage, isEmptyMessage } from "#lib/draft-message.ts";
  import { type DraftChoice, isSameChoice } from "#lib/draft-store.ts";
  import { draftUploads } from "#lib/draft-uploads.ts";
  import {
    attach,
    canSend,
    detach,
    type Draft,
    EMPTY_DRAFT,
    messageToKeep,
    putBack,
    replaceMessage,
    submitDraft,
    writeDraft,
  } from "#lib/message-draft.ts";
  import type { ModelOption } from "#lib/model-choice.ts";
  import { isSendKey } from "#lib/send-key.ts";
  import { signOutState } from "#lib/sign-out-state.ts";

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
    /** False while the text answers a question: the files stay for the next message. */
    canAttach?: boolean;
    /** Sends the message; gives why it was refused, and it then stays, or undefined once sent. Never throws. */
    onsend: (text: string, attachments: Attachment[]) => Promise<string | undefined>;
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
    canAttach = true,
    onsend,
    field = $bindable(),
    modelField = $bindable(),
  }: Props = $props();

  const id = $props.id();

  const keeper = new DraftKeeper({
    // svelte-ignore state_referenced_locally
    id: draftId,
    storage: openStorage(() => localStorage),
    signOut: signOutState,
    onFollow: (message) => {
      draft = replaceMessage(draft, message);
    },
    onRefusal: (isRefused) => {
      isSaveRefused = isRefused;
    },
  });

  let draft = $state.raw<Draft>(replaceMessage(EMPTY_DRAFT, keeper.open() ?? { text: "" }));
  /** The files that the core does not have yet, or refused. */
  let uploads = $state.raw<Upload[]>([]);
  /** The ids of the files that the core no longer has: it deletes those that wait too long. */
  let missingIds = $state.raw<string[]>([]);
  // Svelte sets it to null when the input leaves the page.
  let attachButton = $state<HTMLButtonElement | null>(null);
  let filePicker = $state<HTMLInputElement | null>(null);
  /** Whether the browser refused to keep the draft the last time. */
  let isSaveRefused = $state(false);
  /** The choice last kept, or the one with which the input opened. */
  // svelte-ignore state_referenced_locally
  let keptChoice = draftChoice;

  /** Whether a paste of files was refused, since the text answers a question. */
  let isPasteRefused = $state(false);
  /** Whether the input has left the screen; a message that it sent may still wait for its answer. */
  let hasLeft = false;

  // svelte-ignore state_referenced_locally
  const sending = draftUploads.of(draftId);
  const leaveUploads = sending.open({
    // Those that leave with a message no longer count for the next one.
    attached: () => draft.attachments.filter((one) => !draft.sentFiles.includes(one)),
    onChange: (next) => {
      uploads = next;
    },
    onUploaded: (attachment) => {
      draft = attach(draft, attachment);
      keep();
    },
  });

  /** Whether the message can leave: with its files, once the core has them all. */
  const isReady = $derived(canSend(draft, canAttach) && !(canAttach && isUploading(uploads)));
  const filesProblem = $derived(attachmentsProblem(draft.attachments));
  const isTooLong = $derived(draft.text.length > MESSAGE_TEXT_MAX_LENGTH);

  // An equal choice built again is not a change: saving then could bring a sent text back.
  $effect(() => {
    if (!isSameChoice(keptChoice, draftChoice)) {
      keptChoice = draftChoice;
      untrack(keep);
    }
  });

  onMount(() => {
    void findMissing();
  });

  // The message also leaves the screen, which may show it until the sign-in page is there.
  onMount(() =>
    signOutState.follow(() => {
      keeper.forgetAfterSignOut();
      draft = EMPTY_DRAFT;
    }),
  );

  onDestroy(() => {
    hasLeft = true;
    // Otherwise a file that arrives now would join, in the storage, a message that is leaving.
    if (!draft.isSending) {
      leaveUploads();
    }
    keeper.close();
  });

  /** Keeps the message as it is now; once the input has left, only if nothing else changed its draft. */
  function keep(): void {
    const content = { ...draftChoice, ...messageToKeep(draft) };
    if (hasLeft) {
      keeper.saveNow(content);
    } else {
      keeper.write(content);
    }
  }

  /** Looks for the files that the core no longer has, to say which ones before they refuse the message. */
  async function findMissing(): Promise<void> {
    missingIds = await missingAttachments(draft.attachments, fetch);
  }

  /** Puts a message taken back before the one written, and keeps both at once. */
  export function takeBack(message: DraftMessage): void {
    draft = putBack(draft, message);
    keeper.saveNow({ ...draftChoice, ...messageToKeep(draft) });
  }

  /** Sends these files to the core, for this message; does nothing while the text answers a question. */
  export function attachFiles(files: NamedFile[]): void {
    if (canAttach) {
      sending.add(files);
    }
  }

  /** Attaches the files of a paste, or leaves it to the text area when there is none. */
  function paste(event: ClipboardEvent): void {
    const names = [...draft.attachments, ...uploads].map((file) => file.name);
    const files = pastedFiles(event.clipboardData, names);
    if (files.length > 0) {
      event.preventDefault();
      isPasteRefused = !canAttach;
      attachFiles(files);
    }
  }

  /** Takes this file away from the message, and from the core. */
  function remove(attachment: Attachment): void {
    draft = detach(draft, attachment.id);
    keep();
    void removeAttachment(attachment.id, fetch);
    // The button that had the keyboard is gone with the file.
    attachButton?.focus();
  }

  /** Sends the message once, however many times it is asked before the answer; clears it once sent. */
  async function send(): Promise<void> {
    if (isReady) {
      const sendsFiles = canAttach;
      draft = submitDraft(draft, sendsFiles);
      const refusal = await onsend(draft.text, draft.sentFiles);
      // Even once the input has left the screen, as it does when a conversation starts.
      draft = keeper.settle(draft, refusal, draftChoice);
      if (hasLeft) {
        leaveUploads();
      }
      if (refusal !== undefined) {
        await findMissing();
      } else if (sendsFiles) {
        sending.forgetRefused();
      }
    }
  }
</script>

<svelte:window
  onpagehide={() => {
    keeper.flush();
  }}
  onstorage={(event: StorageEvent) => {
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
  <MessageFiles
    attachments={draft.attachments}
    {uploads}
    {missingIds}
    canRemove={!draft.isSending}
    onremove={remove}
    onremoveupload={(key: number) => {
      sending.remove(key);
      attachButton?.focus();
    }}
  />

  <!-- Read-only while it is sent, so that nothing typed meanwhile is cleared with it. -->
  <textarea
    bind:this={field}
    bind:value={
      () => draft.text,
      (text) => {
        draft = writeDraft(draft, text);
        isPasteRefused = false;
        keep();
      }
    }
    style:min-height="{rows}lh"
    {placeholder}
    aria-label={label}
    aria-describedby="{id}-problem"
    aria-invalid={isTooLong}
    readonly={draft.isSending}
    onpaste={paste}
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
    {:else if !canAttach && isPasteRefused}
      <p role="alert" class="m-0 text-[13px] text-danger">
        An answer takes no file: attach it to your next message.
      </p>
    {:else if canAttach && filesProblem !== undefined}
      <p role="alert" class="m-0 text-[13px] text-danger">{filesProblem}</p>
    {/if}
  </div>
  <!-- Apart from the alert, which would be read again with each character. -->
  {#if isTooLong}
    <p class="m-0 text-[13px] text-muted">{characterCount(draft.text)}</p>
  {/if}

  <div role="status" class="empty:hidden">
    {#if isSaveRefused && !isEmptyMessage(draft)}
      <p class="m-0 text-[13px] text-warning">
        This browser does not keep drafts: this message is lost if you leave the page.
      </p>
    {/if}
  </div>

  <div class="flex items-center gap-2.5">
    <!-- Not "disabled", for the same reason as the button that sends. -->
    <button
      bind:this={attachButton}
      type="button"
      aria-label="Attach files"
      title={canAttach ? "Attach files" : "An answer takes no file"}
      aria-disabled={!canAttach}
      onclick={() => {
        if (canAttach) {
          filePicker?.click();
        }
      }}
      class="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border border-line-strong bg-transparent text-ink hover:bg-selected aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" class="stroke-current" aria-hidden="true">
        <path d="M12 5v14M5 12h14" stroke-width="2" stroke-linecap="round" />
      </svg>
    </button>
    <input
      bind:this={filePicker}
      type="file"
      multiple
      hidden
      onchange={(event) => {
        attachFiles(namedFiles(event.currentTarget.files));
        // So that the same file can be chosen again.
        event.currentTarget.value = "";
      }}
    />
    {#if agent !== undefined}
      <span
        class="flex max-w-[45%] shrink-0 items-center gap-2 rounded-lg border border-line-strong bg-selected px-2.5 py-1.5 text-[13px]"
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
      aria-disabled={!isReady}
      class="ml-auto min-h-11 cursor-pointer rounded-lg border-0 bg-brand px-[18px] text-sm font-semibold text-on-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    >
      {draft.isSending ? sendingLabel : sendLabel}
    </button>
  </div>
</form>
