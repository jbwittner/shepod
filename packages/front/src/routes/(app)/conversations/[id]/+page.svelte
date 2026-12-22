<script lang="ts">
  import ConversationPanel from "#lib/components/ConversationPanel.svelte";

  import type { PageProps } from "./$types";

  let { params }: PageProps = $props();
</script>

<!-- A new panel for each conversation: its stream, its timers and its text go with the previous one. -->
{#key params.id}
  <ConversationPanel id={params.id} />
{/key}
