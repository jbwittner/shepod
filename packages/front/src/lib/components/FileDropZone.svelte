<script lang="ts">
  import type { Snippet } from "svelte";

  import { carriesFiles, type NamedFile, namedFiles } from "#lib/attachments.ts";

  type Props = {
    /** Whether files can be attached now; the page around refuses them otherwise. */
    canDrop: boolean;
    ondrop: (files: NamedFile[]) => void;
    children: Snippet;
  };

  let { canDrop, ondrop, children }: Props = $props();
</script>

<!-- The button of the message bar does the same with the keyboard. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="contents"
  ondragover={(event) => {
    // Otherwise the page around refuses the drop.
    if (canDrop && carriesFiles(event.dataTransfer) && event.dataTransfer !== null) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  }}
  ondrop={(event) => {
    if (canDrop && carriesFiles(event.dataTransfer)) {
      event.preventDefault();
      ondrop(namedFiles(event.dataTransfer?.files ?? null));
    }
  }}
>
  {@render children()}
</div>
