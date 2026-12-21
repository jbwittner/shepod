<script lang="ts">
  import { MESSAGE_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";

  import { messageProblem } from "#lib/conversations.ts";
  import { isSendKey } from "#lib/send-key.ts";

  type Props = {
    label: string;
    placeholder: string;
    /** Lines shown while the text is short. */
    rows: number;
    /** Name of the agent the message goes to; undefined until it is known. */
    agent: string | undefined;
    sendLabel: string;
    sendingLabel: string;
    /** Sends the text; gives why it was refused, and the text then stays, or undefined once sent. */
    onsend: (text: string) => Promise<string | undefined>;
  };

  let { label, placeholder, rows, agent, sendLabel, sendingLabel, onsend }: Props = $props();

  const id = $props.id();

  let text = $state("");
  let isSending = $state(false);
  let refusal = $state<string | undefined>(undefined);

  const isTooLong = $derived(text.length > MESSAGE_TEXT_MAX_LENGTH);
  const canSend = $derived(!isSending && messageProblem(text) === undefined);

  /** Sends the text once, however many times it is asked before the answer; clears it once sent. */
  async function send(): Promise<void> {
    if (canSend) {
      isSending = true;
      refusal = undefined;
      refusal = await onsend(text);
      if (refusal === undefined) {
        text = "";
      }
      isSending = false;
    }
  }
</script>

<form
  onsubmit={(event) => {
    event.preventDefault();
    void send();
  }}
  class="flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-3 focus-within:border-mark"
>
  <!-- Read-only while it is sent, so that nothing typed meanwhile is cleared with it. -->
  <textarea
    bind:value={text}
    style:min-height="{rows}lh"
    {placeholder}
    aria-label={label}
    aria-describedby="{id}-problem"
    aria-invalid={isTooLong}
    readonly={isSending}
    oninput={() => {
      refusal = undefined;
    }}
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
      <p role="alert" class="m-0 text-[13px] text-danger">{messageProblem(text)}</p>
    {:else if refusal !== undefined}
      <p role="alert" class="m-0 text-[13px] wrap-anywhere text-danger">{refusal}</p>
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
    <!-- Not "disabled": a button that is would lose the focus while the message is sent. -->
    <button
      type="submit"
      aria-disabled={!canSend}
      class="ml-auto min-h-11 cursor-pointer rounded-lg border-0 bg-brand px-[18px] text-sm font-semibold text-on-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    >
      {isSending ? sendingLabel : sendLabel}
    </button>
  </div>
</form>
