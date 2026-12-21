<script lang="ts">
  /** Size of the mark, in pixels. */
  let { size = 56 }: { size?: number } = $props();
</script>

<!-- The hexagon of the design: a pod, with its shepherd at the center. -->
<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  class="stroke-mark"
  stroke-width="1.5"
  aria-hidden="true"
>
  <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" />
  <circle cx="12" cy="12" r="3.5" />
</svg>
