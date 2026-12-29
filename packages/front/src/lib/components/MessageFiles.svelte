<script lang="ts">
  import { type Attachment, AttachmentPath, formatSize } from "@jbwittner/shepod-common";

  import { type Upload, UploadState } from "#lib/attachment-uploads.ts";
  import { isShownImage } from "#lib/attachments.ts";

  type Props = {
    /** The files that the core has. */
    attachments: Attachment[];
    /** Those on their way, or refused. */
    uploads: Upload[];
    /** The ids of those that the core no longer has. */
    missingIds: string[];
    /** False while the message leaves: its files leave with it. */
    canRemove: boolean;
    onremove: (attachment: Attachment) => void;
    onremoveupload: (key: number) => void;
  };

  let { attachments, uploads, missingIds, canRemove, onremove, onremoveupload }: Props = $props();

  const refused = $derived(uploads.filter((upload) => upload.state === UploadState.refused));
  const missing = $derived(attachments.filter((one) => missingIds.includes(one.id)));
</script>

<!-- Not "disabled": a button that is would lose the focus. -->
{#snippet removeButton(name: string, isAllowed: boolean, remove: () => void)}
  <button
    type="button"
    aria-label={`Remove ${name}`}
    aria-disabled={!isAllowed}
    onclick={() => {
      if (isAllowed) {
        remove();
      }
    }}
    class="grid size-7 shrink-0 cursor-pointer place-items-center rounded border-0 bg-transparent text-base text-muted hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
  >
    <span aria-hidden="true">×</span>
  </button>
{/snippet}

{#if attachments.length > 0 || uploads.length > 0}
  <ul aria-label="Attached files" class="m-0 flex list-none flex-wrap gap-2 p-0 text-[13px]">
    {#each attachments as attachment (attachment.id)}
      {@const isMissing = missingIds.includes(attachment.id)}
      <li
        class={[
          "flex max-w-full min-w-0 items-center gap-2 rounded-lg border bg-selected py-1 pr-1 pl-2",
          isMissing ? "border-danger" : "border-line-strong",
        ]}
      >
        {#if isShownImage(attachment) && !isMissing}
          <!-- The name beside it says the same. -->
          <img
            src={AttachmentPath.attachment(attachment.id)}
            alt=""
            class="size-8 shrink-0 rounded object-cover"
          />
        {/if}
        <span class="min-w-0 truncate">{attachment.name}</span>
        <span class="shrink-0 text-muted">
          {isMissing ? "missing" : formatSize(attachment.size)}
        </span>
        {@render removeButton(attachment.name, canRemove, () => {
          onremove(attachment);
        })}
      </li>
    {/each}
    {#each uploads as upload (upload.key)}
      {@const isRefused = upload.state === UploadState.refused}
      <li
        class={[
          "flex max-w-full min-w-0 items-center gap-2 rounded-lg border bg-selected py-1 pr-1 pl-2",
          isRefused ? "border-danger" : "border-line-strong",
        ]}
      >
        <span class="min-w-0 truncate">{upload.name}</span>
        <span class={["shrink-0", isRefused ? "text-danger" : "text-muted"]}>
          {isRefused ? "refused" : "sending…"}
        </span>
        {@render removeButton(upload.name, true, () => {
          onremoveupload(upload.key);
        })}
      </li>
    {/each}
  </ul>
{/if}

<div role="alert" class="flex flex-col gap-1 text-[13px] wrap-anywhere text-danger empty:hidden">
  {#each refused as upload (upload.key)}
    <p class="m-0">{upload.name}: {upload.problem}</p>
  {/each}
  {#each missing as attachment (attachment.id)}
    <p class="m-0">{attachment.name}: no longer in Shepod. Remove it, then attach it again.</p>
  {/each}
</div>
