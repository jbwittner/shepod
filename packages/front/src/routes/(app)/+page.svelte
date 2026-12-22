<script lang="ts">
  import { onDestroy } from "svelte";

  import { agentProblem } from "#lib/agent-label.ts";
  import { requestedAgent } from "#lib/agent-link.ts";
  import AgentCard from "#lib/components/AgentCard.svelte";
  import MessageInput from "#lib/components/MessageInput.svelte";
  import { startConversation } from "#lib/conversations.ts";
  import { modelOptions, requestedModel, selectedModel } from "#lib/model-choice.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";

  const workspace = getWorkspace();

  let chosenName = $state<string | undefined>(requestedAgent(page.url));
  /** The model picked for the chosen agent; undefined for its profile's. */
  let pickedModel = $state<string | undefined>(undefined);
  let messageField = $state<HTMLTextAreaElement | undefined>(undefined);
  let hasLeft = false;

  const agents = $derived(workspace.agents ?? []);
  const chosen = $derived(agents.find((agent) => agent.name === chosenName));
  const chosenModel = $derived(selectedModel(pickedModel, undefined, chosen?.model));
  /** Why the chosen agent can no longer take a message; undefined while it can. */
  const chosenProblem = $derived.by(() => {
    let problem: string | undefined;
    if (chosen !== undefined) {
      problem = agentProblem(chosen);
    }
    return problem;
  });

  // Chosen once, never replaced: a message must not go to another agent because this one left.
  $effect(() => {
    const available = agents.find((agent) => agentProblem(agent) === undefined);
    if (chosenName === undefined && available !== undefined) {
      chosenName = available.name;
    }
  });

  /** Chooses this agent and puts the cursor in the message; a model picked for another agent is dropped. */
  function choose(name: string): void {
    if (name !== chosenName) {
      pickedModel = undefined;
    }
    chosenName = name;
    messageField?.focus();
  }

  // Read after each navigation: the sidebar's links lead here from this same page too, which then stays.
  afterNavigate(() => {
    const requestedName = requestedAgent(page.url);
    if (requestedName !== undefined) {
      choose(requestedName);
    }
  });

  onDestroy(() => {
    hasLeft = true;
  });

  /** Starts the conversation and goes to it, unless the visitor went elsewhere meanwhile. */
  async function start(text: string): Promise<string | undefined> {
    let refusal: string | undefined;
    if (chosenName === undefined) {
      refusal = "Choose an agent first.";
    } else if (chosenProblem !== undefined) {
      refusal = chosenProblem;
    } else {
      const result = await startConversation(chosenName, text, requestedModel(chosenModel), fetch);
      void workspace.refresh();
      if (!result.ok) {
        refusal = result.message;
      } else if (!hasLeft) {
        await goto(resolve("/(app)/conversations/[id]", { id: result.value.id }));
      }
    }
    return refusal;
  }
</script>

<svelte:head>
  <title>New conversation · shepod</title>
</svelte:head>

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
            isChosen={agent.name === chosenName && chosenProblem === undefined}
            onchoose={() => {
              choose(agent.name);
            }}
          />
        {/each}
      </div>
    {/if}

    {#if chosen !== undefined && chosenProblem !== undefined}
      <p role="alert" class="m-0 text-[13px] text-warning">
        {chosen.name} can no longer take a message: choose another agent, or wait for it.
      </p>
    {/if}

    <MessageInput
      bind:field={messageField}
      label="First message"
      placeholder="Describe the task…"
      rows={4}
      agent={chosenName}
      models={modelOptions(chosen?.model)}
      model={chosenModel}
      onmodel={(value: string) => {
        pickedModel = value;
      }}
      sendLabel="Start"
      sendingLabel="Starting…"
      onsend={start}
    />
  </div>
</div>
