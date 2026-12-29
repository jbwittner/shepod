import {
  AGENT_MODELS_MAX,
  type AgentModel,
  AgentProvider,
  Effort,
  isModelOf,
  ModelNameSchema,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import type { CodexClient } from "./codex-rpc.ts";

/** The request that says which login Codex uses, and renews it when asked to. */
const ACCOUNT_METHOD = "account/read";

/** The request that gives one page of the models of the account. */
const MODELS_METHOD = "model/list";

/** The type of the only account that is accepted. */
const CHATGPT_TYPE = "chatgpt";

/** The input of a model that sees images. */
const IMAGE_INPUT = "image";

/** Most pages read, so that a list without an end is not read for ever. */
const MODEL_PAGES_MAX = 20;

/** What Codex says of its login: the one of ChatGPT, none that works, or another type. */
export const CodexAccount = { confirmed: "confirmed", none: "none", other: "other" } as const;

export type CodexAccountValue = (typeof CodexAccount)[keyof typeof CodexAccount];

/** A model of the account; the mark of those that see no image stays in the agent. */
export type CodexModel = AgentModel & { isTextOnly?: true };

/** The answer about the account. Its e-mail and its workspace are not read. */
const AccountSchema = z.object({ account: z.object({ type: z.string() }).nullable() });

/** One page of models, each of which is read apart. */
const ModelPageSchema = z.object({
  data: z.array(z.unknown()),
  nextCursor: z.string().nullish(),
});

/** What is read of a model; a name that the contract refuses makes it unreadable. */
const CodexModelSchema = z.object({
  model: ModelNameSchema,
  hidden: z.boolean(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
  inputModalities: z.array(z.string()).optional(),
});

/**
 * Asks Codex for its account, after a renewal of the login if asked. Rejects when it is not known,
 * without network for example: this is not a missing login.
 */
export async function readAccount(
  client: CodexClient,
  isRenewal: boolean,
  timeoutMs: number,
): Promise<CodexAccountValue> {
  const answer = await client.request(ACCOUNT_METHOD, { refreshToken: isRenewal }, timeoutMs);
  const { account } = AccountSchema.parse(answer);
  let value: CodexAccountValue;
  if (account === null) {
    value = CodexAccount.none;
  } else if (account.type === CHATGPT_TYPE) {
    value = CodexAccount.confirmed;
  } else {
    value = CodexAccount.other;
  }
  return value;
}

/**
 * Lists the models that the account may use and that Shepod can offer, with the efforts that both
 * know. Rejects when a page cannot be read.
 */
export async function listModels(client: CodexClient): Promise<CodexModel[]> {
  const models = new Map<string, CodexModel>();
  let cursor: string | null | undefined = null;
  for (let page = 1; page <= MODEL_PAGES_MAX && cursor !== undefined; page += 1) {
    const answer = ModelPageSchema.parse(await client.request(MODELS_METHOD, { cursor }));
    for (const entry of answer.data) {
      const model = CodexModelSchema.safeParse(entry).data;
      const isOffered =
        model !== undefined && !model.hidden && isModelOf(AgentProvider.codex, model.model);
      if (isOffered) {
        const names = model.supportedReasoningEfforts.map((effort) => effort.reasoningEffort);
        const efforts = Object.values(Effort).filter((effort) => names.includes(effort));
        const listed: CodexModel = { name: model.model, efforts };
        // Codex may not list the inputs: nothing then says that the model refuses images.
        if (model.inputModalities?.includes(IMAGE_INPUT) === false) {
          listed.isTextOnly = true;
        }
        models.set(model.model, listed);
      }
    }
    cursor = answer.nextCursor ?? undefined;
  }
  return [...models.values()].slice(0, AGENT_MODELS_MAX);
}
