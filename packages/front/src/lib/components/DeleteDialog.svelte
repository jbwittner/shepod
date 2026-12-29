<script lang="ts">
  import {
    ConversationDeletion,
    type DeletionView,
    isCheckEnded,
    UNCHECKED_DELETION,
  } from "#lib/conversation-deletion.ts";
  import { describeLoss } from "#lib/loss-text.ts";

  let {
    conversationId,
    title,
    isWorking,
    ondeleted,
  }: {
    conversationId: string;
    title: string;
    /** Whether a turn runs, which the deletion stops. */
    isWorking: boolean;
    /** Told once the conversation is deleted, with the dialog closed. */
    ondeleted: () => void;
  } = $props();

  let dialog = $state<HTMLDialogElement | null>(null);
  /** What is on screen: a class cannot be followed by Svelte, so it gives a new view each time. */
  let view = $state.raw<DeletionView>(UNCHECKED_DELETION);

  const deletion = new ConversationDeletion({
    // The panel that holds this dialog is made again for each conversation.
    // svelte-ignore state_referenced_locally
    conversationId,
    fetcher: fetch,
    onChange: (next) => {
      view = next;
    },
  });

  const report = $derived(view.loss === undefined ? undefined : describeLoss(view.loss));
  const canDelete = $derived(isCheckEnded(view) && !view.isDeleting);

  /** Opens the dialog, and asks again what would be lost: the agent may have worked since. */
  export function open(): void {
    dialog?.showModal();
    void deletion.check();
  }

  /** Closes the dialog, unless the deletion is on its way: its result must be seen. */
  function close(): void {
    if (!view.isDeleting) {
      dialog?.close();
    }
  }

  /** Deletes the conversation; a refusal stays on screen. */
  async function confirm(): Promise<void> {
    if (await deletion.delete()) {
      dialog?.close();
      ondeleted();
    }
  }
</script>

<!-- A modal dialog: the browser gives the focus to its first button, then back to the one that opened it. -->
<dialog
  bind:this={dialog}
  aria-labelledby="delete-title"
  oncancel={(event) => {
    if (view.isDeleting) {
      event.preventDefault();
    }
  }}
  class="m-auto max-h-[85dvh] w-[min(520px,92vw)] rounded-xl border border-line bg-canvas p-6 text-ink backdrop:bg-black/50"
>
  <h2 id="delete-title" class="m-0 text-[17px] font-bold wrap-anywhere">Delete "{title}"?</h2>
  {#if isWorking}
    <p class="mt-3 mb-0 text-warning">The agent is working: it will be stopped.</p>
  {/if}
  <div role="status" class="mt-3 leading-relaxed wrap-anywhere">
    {#if view.isChecking}
      <p class="m-0 text-muted">Checking what would be lost…</p>
    {:else if view.problem !== undefined}
      <p class="m-0 text-warning">Cannot check what would be lost. {view.problem}</p>
    {:else if report?.nothingFound !== undefined}
      <p class="m-0">{report.nothingFound}</p>
    {:else if report !== undefined}
      <p class="m-0 font-semibold text-warning">Work that exists nowhere else:</p>
      <ul class="my-1.5 pl-5">
        {#each report.repositories as { name, text } (name)}
          <li><span class="font-semibold">{name}</span>: {text}</li>
        {/each}
        {#each report.notes as note (note)}
          <li>{note}</li>
        {/each}
      </ul>
    {/if}
  </div>
  <p class="mt-3 mb-0 leading-relaxed">
    The messages, and the whole folder on the agent, are deleted for good, with the files that Git
    ignores. This cannot be undone.
  </p>
  {#if view.refusal !== undefined}
    <p role="alert" class="mt-3 mb-0 wrap-anywhere text-danger">{view.refusal}</p>
  {/if}
  <div class="mt-5 flex justify-end gap-2.5">
    <button
      type="button"
      aria-disabled={view.isDeleting}
      onclick={close}
      class="min-h-9 cursor-pointer rounded-md border border-line-strong bg-transparent px-3.5 text-sm text-ink hover:bg-surface aria-disabled:cursor-wait aria-disabled:opacity-70"
    >
      Cancel
    </button>
    <button
      type="button"
      aria-disabled={!canDelete}
      onclick={confirm}
      class="min-h-9 cursor-pointer rounded-md border border-danger bg-transparent px-3.5 text-sm text-danger hover:bg-surface aria-disabled:cursor-wait aria-disabled:opacity-70"
    >
      {view.isDeleting ? "Deleting…" : "Delete"}
    </button>
  </div>
</dialog>
