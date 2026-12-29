<script lang="ts">
  import { type Attachment, AttachmentPath, formatSize } from "@jbwittner/shepod-common";

  import { isShownImage } from "#lib/attachments.ts";

  /** The files of a message of the conversation. */
  let { attachments }: { attachments: Attachment[] } = $props();
</script>

<ul aria-label="Attached files" class="m-0 mb-1.5 flex list-none flex-col items-end gap-1.5 p-0">
  {#each attachments as attachment (attachment.id)}
    {@const { id, name, size, width, height } = attachment}
    <li class="max-w-full min-w-0">
      <!-- Served by the core, not pages of the front end. -->
      <!-- eslint-disable svelte/no-navigation-without-resolve -->
      {#if isShownImage(attachment)}
        <a href={AttachmentPath.attachment(id)} target="_blank" rel="noreferrer" class="block">
          <!-- Its dimensions keep its place while it loads. -->
          <img
            src={AttachmentPath.attachment(id)}
            alt={name}
            {width}
            {height}
            loading="lazy"
            class="max-h-80 max-w-full rounded-lg object-contain object-right"
          />
        </a>
      {:else}
        <a
          href={AttachmentPath.attachment(id)}
          download={name}
          class="flex min-w-0 items-baseline gap-2 rounded-lg border border-line-strong px-3 py-2 text-[13px] text-ink"
        >
          <span class="min-w-0 wrap-anywhere">{name}</span>
          <span class="shrink-0 text-muted">{formatSize(size)}</span>
        </a>
      {/if}
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
    </li>
  {/each}
</ul>
