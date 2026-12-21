<script lang="ts">
  /** The agent's initial, in a dashed frame when the agent cannot take a message; size in pixels. */
  let { name, isAvailable, size }: { name: string; isAvailable: boolean; size: number } = $props();
</script>

<span
  aria-hidden="true"
  style:width="{size}px"
  style:height="{size}px"
  class={[
    "grid shrink-0 place-items-center rounded-lg border font-mono font-bold uppercase",
    {
      "border-transparent bg-brand text-on-brand": isAvailable,
      "border-dashed border-line-strong text-muted": !isAvailable,
    },
  ]}
>
  {name.charAt(0)}
</span>
