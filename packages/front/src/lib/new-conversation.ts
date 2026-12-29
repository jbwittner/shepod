import type { AgentSummary, Attachment } from "@jbwittner/shepod-common";

import { agentProblem } from "./agent-label.ts";
import { startConversation } from "./conversations.ts";
import type { DraftChoice } from "./draft-store.ts";
import { requestedModel, selectedModel } from "./model-choice.ts";
import type { Fetcher } from "./session.ts";
import type { Workspace } from "./workspace.ts";

/** Whom the first message goes to. */
export type AgentChoice = {
  /** Undefined until an agent is chosen. */
  agentName: string | undefined;
  /** The model picked for this agent; undefined for its default. */
  pickedModel: string | undefined;
};

/** What a new conversation needs, and whom it tells what to show. */
export type NewConversationOptions = {
  fetcher: Fetcher;
  workspace: Workspace;
  /** The agent that the address asks for; undefined when it names none. */
  requestedName: string | undefined;
  /** The choice kept with the draft of the new conversation; undefined when there is none. */
  savedChoice: AgentChoice | undefined;
  /** Called with each new choice, and at once with the first one. */
  onChange: (choice: AgentChoice) => void;
  /** Goes to the conversation of this id, once started. */
  onStarted: (id: string) => Promise<void>;
};

/** Why the agent of this name can no longer take a message; undefined while it can, or is not listed. */
export function chosenProblem(
  agents: AgentSummary[],
  agentName: string | undefined,
): string | undefined {
  const chosen = agents.find((agent) => agent.name === agentName);
  let problem: string | undefined;
  if (chosen !== undefined) {
    problem = agentProblem(chosen);
  }
  return problem;
}

/** The choice to keep with the draft: the saved one until an agent is chosen, so that it is not lost. */
export function draftChoiceOf(
  choice: AgentChoice,
  savedChoice: AgentChoice | undefined,
): DraftChoice {
  let kept = choice;
  const isSavedKept = choice.agentName === undefined && savedChoice !== undefined;
  if (isSavedKept) {
    kept = savedChoice;
  }
  return { agent: kept.agentName, model: kept.pickedModel };
}

/** Holds the choice of an agent and of its model, and starts the conversation with them. */
export class NewConversation {
  private readonly options: NewConversationOptions;
  private choice: AgentChoice = { agentName: undefined, pickedModel: undefined };
  /** Whether the visitor went elsewhere: a conversation started late must not bring them back. */
  private hasLeft = false;

  /** A new conversation with the agent that the address asks for, if any, and its saved model. */
  constructor(options: NewConversationOptions) {
    this.options = options;
    const { requestedName, savedChoice } = options;
    const isSavedAgentAsked =
      requestedName !== undefined && requestedName === savedChoice?.agentName;
    if (isSavedAgentAsked) {
      this.change(savedChoice);
    } else {
      this.change({ agentName: requestedName });
    }
  }

  /**
   * Chooses the saved agent, or else the first that can take a message, unless one is chosen: it is never
   * replaced, since a message must not go to another agent because this one left.
   */
  chooseFirst(): void {
    // Read first and always, so that an effect of the page that calls this follows the lists.
    const agents = this.options.workspace.agents ?? [];
    const { savedChoice } = this.options;
    const isSavedListed =
      savedChoice !== undefined && agents.some((agent) => agent.name === savedChoice.agentName);
    const available = agents.find((agent) => agentProblem(agent) === undefined);
    if (this.choice.agentName === undefined) {
      if (isSavedListed) {
        this.change(savedChoice);
      } else if (available !== undefined) {
        this.change({ agentName: available.name });
      }
    }
  }

  /** Chooses this agent; a model picked for another one is dropped. */
  choose(name: string): void {
    if (name !== this.choice.agentName) {
      this.change({ agentName: name, pickedModel: undefined });
    }
  }

  /** Picks this value of the selector of the model. */
  pickModel(model: string): void {
    this.change({ pickedModel: model });
  }

  /**
   * Starts the conversation with this message and its files, and goes to it, unless the visitor went elsewhere meanwhile. Gives why it
   * was refused, or undefined once started. Never throws.
   */
  async start(text: string, attachments: Attachment[] = []): Promise<string | undefined> {
    const { fetcher, workspace, onStarted } = this.options;
    const { agentName, pickedModel } = this.choice;
    const agents = workspace.agents ?? [];
    const problem = chosenProblem(agents, agentName);
    let refusal: string | undefined;
    if (agentName === undefined) {
      refusal = "Choose an agent first.";
    } else if (problem !== undefined) {
      refusal = problem;
    } else {
      const chosen = agents.find((agent) => agent.name === agentName);
      const model = requestedModel(selectedModel(pickedModel, undefined, chosen));
      const result = await startConversation(agentName, text, model, fetcher, attachments);
      void workspace.refresh();
      if (!result.ok) {
        refusal = result.message;
      } else if (!this.hasLeft) {
        await onStarted(result.value.id);
      }
    }
    return refusal;
  }

  /** Says that the visitor left the page; what was sent before still settles. */
  leave(): void {
    this.hasLeft = true;
  }

  /** Changes these parts of the choice. */
  private change(parts: Partial<AgentChoice>): void {
    this.choice = { ...this.choice, ...parts };
    this.options.onChange(this.choice);
  }
}
