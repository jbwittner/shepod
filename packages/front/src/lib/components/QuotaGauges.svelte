<script lang="ts">
  import type { QuotaGauge } from "#lib/quotas.ts";

  type Props = { gauges: QuotaGauge[] };

  let { gauges }: Props = $props();
</script>

{#if gauges.length > 0}
  <section
    aria-label="Quotas"
    class="flex max-h-[40%] shrink-0 flex-col gap-2 border-t border-line px-2 pt-3"
  >
    <h2 class="m-0 text-[11px] font-semibold tracking-[1.5px] text-muted uppercase">Quotas</h2>
    <ul class="m-0 flex min-h-0 list-none flex-col gap-2.5 overflow-y-auto p-0 pr-1">
      {#each gauges as gauge (gauge.key)}
        <li class="text-xs">
          <div class="flex justify-between gap-2">
            <span class="font-semibold">{gauge.label}</span>
            {#if gauge.percent !== undefined}
              <span class={{ "font-semibold text-warning": gauge.isHigh }}>{gauge.percent}%</span>
            {/if}
          </div>
          <div
            role="meter"
            aria-label={[gauge.label, gauge.agents].filter(Boolean).join(", ")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={gauge.percent}
            aria-valuetext={gauge.percent === undefined ? gauge.note : undefined}
            class="mt-1 h-1.5 overflow-hidden rounded-full bg-selected"
          >
            <div
              style:width="{gauge.percent ?? 0}%"
              class={["h-full rounded-full", gauge.isHigh ? "bg-warning" : "bg-mark"]}
            ></div>
          </div>
          {#if gauge.note !== ""}
            <p class="m-0 mt-1 text-muted">{gauge.note}</p>
          {/if}
          {#if gauge.agents !== undefined}
            <p class="m-0 text-muted wrap-anywhere">{gauge.agents}</p>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}
