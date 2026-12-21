<script lang="ts">
  import { AgentState, type AgentSummary } from "@jbwittner/shepod-common";

  import { agentProblem, describeAgent } from "#lib/agent-label.ts";

  /** The agent whose state is shown. */
  let { agent }: { agent: AgentSummary } = $props();

  /** Green when it can work, amber when it is there but cannot, grey when it is offline. */
  const color = $derived.by(() => {
    let name = "text-online";
    if (agent.state === AgentState.offline) {
      name = "text-muted";
    } else if (agentProblem(agent) !== undefined) {
      name = "text-warning";
    }
    return name;
  });
</script>

<span class={["block text-xs", color]}>{describeAgent(agent)}</span>
