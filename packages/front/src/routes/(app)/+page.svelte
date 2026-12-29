<script lang="ts">
  import type { Attachment } from "@jbwittner/shepod-common";
  import { onDestroy, onMount } from "svelte";

  import { requestedAgent } from "#lib/agent-link.ts";
  import type { NamedFile } from "#lib/attachments.ts";
  import { openStorage } from "#lib/browser-storage.ts";
  import AgentCard from "#lib/components/AgentCard.svelte";
  import FileDropZone from "#lib/components/FileDropZone.svelte";
  import MessageInput from "#lib/components/MessageInput.svelte";
  import type { DraftMessage } from "#lib/draft-message.ts";
  import { NEW_CONVERSATION_DRAFT, readDraft } from "#lib/draft-store.ts";
  import { modelOptions, selectedModel } from "#lib/model-choice.ts";
  import {
    type AgentChoice,
    chosenProblem,
    draftChoiceOf,
    NewConversation,
  } from "#lib/new-conversation.ts";
  import { openInputs } from "#lib/open-inputs.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";

  const workspace = getWorkspace();

  const requestedName = requestedAgent(page.url);

  /** What was chosen for the draft with which the page opens. */
  const saved = readDraft(
    openStorage(() => localStorage),
    NEW_CONVERSATION_DRAFT,
  );
  const savedChoice: AgentChoice = { agentName: saved?.agent, pickedModel: saved?.model };

  let choice = $state.raw<AgentChoice>({ agentName: undefined, pickedModel: undefined });
  let messageField = $state<HTMLTextAreaElement | undefined>(undefined);

  let messageInput = $state<{
    takeBack: (message: DraftMessage) => void;
    attachFiles: (files: NamedFile[]) => void;
  } | null>(null);

  const newConversation = new NewConversation({
    fetcher: fetch,
    workspace,
    requestedName,
    savedChoice,
    onChange: (next) => {
      choice = next;
    },
    onStarted: (id) => goto(resolve("/(app)/conversations/[id]", { id })),
  });

  const agents = $derived(workspace.agents ?? []);
  const chosen = $derived(agents.find((agent) => agent.name === choice.agentName));
  const chosenModel = $derived(selectedModel(choice.pickedModel, undefined, chosen));
  const problem = $derived(chosenProblem(agents, choice.agentName));

  // Tried again each time the lists are read: this effect follows them because chooseFirst looks at
  // them first.
  $effect(() => {
    newConversation.chooseFirst();
  });

  /** Chooses this agent and puts the cursor in the message. */
  function choose(name: string): void {
    newConversation.choose(name);
    messageField?.focus();
  }

  // Read after each navigation: the sidebar's links lead here from this same page too, which then stays.
  afterNavigate(() => {
    const nextName = requestedAgent(page.url);
    if (nextName !== undefined) {
      choose(nextName);
    }
  });

  // For the files that arrived while this page was left, when the browser keeps no draft.
  onMount(() =>
    openInputs.open(NEW_CONVERSATION_DRAFT, (message) => messageInput?.takeBack(message)),
  );

  onDestroy(() => {
    newConversation.leave();
  });
</script>

<svelte:head>
  <title>New conversation · shepod</title>
</svelte:head>

<FileDropZone canDrop={true} ondrop={(files: NamedFile[]) => messageInput?.attachFiles(files)}>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-8 md:py-14">
    <div class="mx-auto flex w-full max-w-[780px] flex-col gap-6">
      <div>
        <h1 class="m-0 text-[28px] font-bold">New conversation</h1>
        <p id="choice" class="m-0 mt-1 text-muted">Which agent do you want to talk to?</p>
      </div>

      {#if workspace.agents === undefined}
        <p class="m-0 text-muted">Loading the agents…</p>
      {:else if agents.length === 0}
        <p class="m-0 text-muted">
          No agent declared in the core's <code class="font-mono">SHEPOD_CORE_TOKENS</code>.
        </p>
      {:else}
        <div
          role="group"
          aria-labelledby="choice"
          class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {#each agents as agent (agent.name)}
            <AgentCard
              {agent}
              isChosen={agent.name === choice.agentName && problem === undefined}
              onchoose={() => {
                choose(agent.name);
              }}
            />
          {/each}
        </div>
      {/if}

      {#if chosen !== undefined && problem !== undefined}
        <p role="alert" class="m-0 text-[13px] text-warning">
          {chosen.name} can no longer take a message: choose another agent, or wait for it.
        </p>
      {/if}

      <MessageInput
        bind:this={messageInput}
        draftId={NEW_CONVERSATION_DRAFT}
        draftChoice={draftChoiceOf(choice, savedChoice)}
        bind:field={messageField}
        label="First message"
        placeholder="Describe the task…"
        rows={4}
        agent={choice.agentName}
        models={modelOptions(chosen)}
        model={chosenModel}
        onmodel={(value: string) => {
          newConversation.pickModel(value);
        }}
        sendLabel="Start"
        sendingLabel="Starting…"
        onsend={(text: string, attachments: Attachment[]) =>
          newConversation.start(text, attachments)}
      />
    </div>
  </div>
</FileDropZone>
