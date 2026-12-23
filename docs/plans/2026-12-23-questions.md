# Questions from the agents: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a Claude agent asks a question in the middle of a turn, waits for the user for a time set on the agent, then decides alone.

**Architecture:** the driver asks through a `QuestionDesk`, one per turn, held by the `TurnRunner`: it sends the question, holds the timer, and gives back the reply, the end of the wait or the stop. The core keeps the question in the conversation, and passes one reply on. The front end shows it above the message bar, which then answers it. Codex will use the same desk with its driver, in another plan.

**Tech Stack:** zod, NestJS, the Claude Agent SDK, SvelteKit.

**Spec:** [2026-12-23-questions-design.md](../specs/2026-12-23-questions-design.md)

## What was checked before this plan

With the real Claude Code of the catalog (`0.3.353`) and a fake API, without a token:

| Case                                                         | Result                                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `AskUserQuestion` with `bypassPermissions`                   | `canUseTool` is called, although the SDK warns that it will not be                             |
| a wait of 6 s, and of 400 s                                  | no request to the model during the wait, then the answer is taken; a longer wait was not tried |
| `answers`, or `response` alone                               | the model reads the choices, or "The user responded: …"                                        |
| a refusal                                                    | the model reads its message, and the turn goes on                                              |
| an interruption during the wait                              | the signal of the callback is aborted, and the turn ends as interrupted                        |
| a `read-only` agent                                          | works once `AskUserQuestion` is in its list of tools                                           |
| **a stop, when the refusal arrives before the interruption** | **one more request to the model, unless the refusal has `interrupt: true`**                    |
| **the other tools, once `canUseTool` is given**              | **`EnterPlanMode` and `ExitPlanMode` appear:** both must be disallowed                         |
| **a dangerous command** (`rm -rf` of a system directory)     | **also calls `canUseTool`**, and was refused without it: it must stay refused                  |

## Global Constraints

- The code goes on its own branch, `feat/agent-questions`, and its own pull request, from `main` once the design's pull request (32) is merged, or stacked on its branch until then. Never on the design's branch.
- Every rule of `AGENTS.md`: a failing test first, one test file per method, one `return` at the end, a comment on every function, no magic value.
- The setting: `SHEPOD_QUESTION_TIMEOUT`, from 30 to 86,400 seconds, `0` or `never`; 300 when not set. Any other value: `/readyz` answers 503, the agent still starts.
- `canUseTool` allows nothing but `AskUserQuestion`.
- The model is never called during the wait of a Claude agent.
- `PROTOCOL_VERSION` becomes 4; version 3 is still accepted. The core is updated before the agents, as today.
- The Claude token appears in no question: `TokenRedactor` reads every text first.
- No migration: the events are stored as JSON.

## Review Focus

- A reply that arrives as the wait ends: the user is told, and never loses the text (Tasks 4 and 6).
- Two browser tabs that answer the same question: one is accepted, the other refused (Task 4).
- The agent, or its connection, lost while a reply waits for its confirmation: the request ends with a refusal, it never hangs (Task 4).
- The text written before a question: shown before it, never after (Task 3).
- A key `1` typed in the message bar: a character, never a choice (Task 5).

## Out of scope

The Codex driver; the mockup's page of everything that waits for the user, and its counter in the header.

---

### Task 1: Contract

**Files:**

- Create: `packages/common/src/agent-protocol/questions.ts`
- Modify: `packages/common/src/agent-protocol/{turns,message-type,version}.ts`, `packages/common/src/front-api/{conversations,paths}.ts`, `packages/common/src/index.ts`, `packages/agent/src/turns/fit-event.ts`
- Test: `packages/common/test/agent-protocol/questions/{QuestionReplySchema,QuestionAnswerSchema}.test.ts`; the existing tests of `AgentEventSchema`, `ConversationEventSchema`, `isSupportedProtocolVersion`, `fitEvent`, `eventContentOf`

**Interfaces, all exported by `common`:**

- `Question = { question: string; header: string; isMultiple: boolean; options: { label: string; description: string }[] }`, from `QuestionSchema`. Bounds: question 2,000 characters, header 64, label 200, description 1,000; 0 to 10 options.
- `QUESTIONS_MAX = 4`, `OPTIONS_MAX = 10`, `QUESTION_TIMEOUT_MAX_SECONDS = 86_400`, and one constant for each length.
- `ReplyKind = { choices: "choices", message: "message" }`; `QuestionReply = { kind: "choices"; choices: string[][] } | { kind: "message"; text: string }`: the labels chosen for each question, in order, or an ordinary message (`MessageTextSchema`). `choices` holds 1 to 4 lists of 1 to 10 labels, of 200 characters at most.
  - _Since the architecture review, a reply names its choices by position, from 0 (`choices: number[][]`), no longer by label._
- `QuestionOutcome = { answered: "answered", timedOut: "timed_out", cancelled: "cancelled" }`.
- `QUESTION_ASKED_FIELDS = { questionId: z.uuid(), questions, timeoutSeconds? }` and `QUESTION_CLOSED_FIELDS = { questionId, outcome, reply? }`, shared by both contracts like `TOOL_STARTED_FIELDS`. `timeoutSeconds` is absent for `never`; `reply` is there only when answered.
- `AgentEventKind.questionAsked = "question_asked"` and `.questionClosed = "question_closed"`, with the same names in `ConversationEventKind`.
- `MessageType.questionAnswer = "question_answer"`; `QuestionAnswer = { type; turnId; questionId; reply }`, from `QuestionAnswerSchema`. Task 2 adds it to `CoreMessageSchema`.
- `ConversationState.waiting = "waiting"`: its running turn waits for the user's answer.
- `AnswerRequest = { turnId; questionId; reply }`, from `AnswerRequestSchema`; `ConversationPath.answer(id)` gives `/api/conversations/<id>/answer`; `ApiErrorCode.questionClosed = "question_closed"`.

- [ ] **Step 1: Write the failing tests**

```ts
const REPLY = { kind: "choices", choices: [["Red"], ["S", "M, wide"]] };
expect(QuestionReplySchema.parse(REPLY)).toEqual(REPLY);
expect(QuestionReplySchema.safeParse({ kind: "message", text: " " }).success).toBe(false);
expect(QuestionReplySchema.safeParse({ ...REPLY, text: "x" }).success).toBe(false);
expect(QuestionReplySchema.safeParse({ kind: "choices", choices: [[]] }).success).toBe(false);
// AgentEventSchema and ConversationEventSchema: both events, with and without the optional field.
// isSupportedProtocolVersion: 4 and 3 are accepted, 2 and 5 are not.
// fitEvent: a question, a header, a label and a description too long are cut, never refused;
// a fifth question and an eleventh option are left out; question_closed passes unchanged.
// eventContentOf: both events pass unchanged.
```

- [ ] **Step 2: See them fail,** with `pnpm --filter @jbwittner/shepod-common test` and `pnpm --filter @jbwittner/shepod-agent exec vitest run test/turns/fit-event`: the exports are missing.
- [ ] **Step 3: Write the schemas,** strict objects, and the two branches of `fitEvent`. `PROTOCOL_VERSION = 4`. The existing test that accepts `TURNS_PROTOCOL_VERSION` (2) now refuses it.
- [ ] **Step 4: See them pass,** then `pnpm check`.
- [ ] **Step 5: Commit** `feat: describe the agents' questions in both contracts`

### Task 2: The setting and the desk of questions

**Files:**

- Create: `packages/agent/src/turns/question-desk.ts`
- Modify: `packages/agent/src/config/{config,requirements}.ts`, `packages/agent/src/turns/{agent-driver,turn-runner}.ts`, `packages/agent/src/core-connection/connection.ts`, `packages/agent/src/main.ts`, `packages/common/src/agent-protocol/core-messages.ts`, `packages/agent/dev.env.example`, `docs/configuration.md`, `deploy/compose/compose.yaml`
- Test: `packages/agent/test/config/config/{readConfig,readQuestionTimeout}.test.ts`, `packages/agent/test/config/requirements/listMissingRequirements.test.ts`, `packages/agent/test/turns/question-desk/{ask,answer,close}.test.ts`, `packages/agent/test/turns/turn-runner/{answer,start,stop,stopAll}.test.ts`, `packages/agent/test/core-connection/connection/start.test.ts`

**Interfaces:**

- Consumes: the types of Task 1.
- Produces:
  - `NO_TIME_LIMIT = "never"`; `QuestionTimeout = number | typeof NO_TIME_LIMIT`, in seconds; `readQuestionTimeout(env: NodeJS.ProcessEnv): QuestionTimeout | undefined`, undefined for a wrong value; `AgentConfig.questionTimeout: QuestionTimeout | undefined`.
  - `listMissingRequirements(secrets, home, questionTimeout)`: adds `variable SHEPOD_QUESTION_TIMEOUT: 30 to 86400 seconds, 0 or never` when it is undefined.
  - `QuestionResult = { outcome: "answered"; reply: QuestionReply } | { outcome: "timed_out" } | { outcome: "cancelled" }`.
  - `class QuestionDesk { constructor(timeout: QuestionTimeout, report: (event: AgentEvent) => void); ask(questions: Question[], signal: AbortSignal): Promise<QuestionResult>; answer(questionId: string, reply: QuestionReply): void; close(): void }`.
  - `DriverTurn.ask?: (questions: Question[], signal: AbortSignal) => Promise<QuestionResult>`: absent with `0`, when the agent never asks.
  - `TurnRunnerOptions.questionTimeout: QuestionTimeout`; `TurnRunner.answer(message: QuestionAnswer): void`.
  - `CoreConnectionOptions.onMessage` also receives a `QuestionAnswer`.

- [ ] **Step 1: Write the failing tests of the setting.** `readQuestionTimeout`: not set or empty → 300; `"30"`, `"86400"`, `"0"` and `"never"` → 30, 86400, 0 and `"never"`; `"29"`, `"86401"`, `"-1"`, `"60.5"`, `"1e3"`, `"5m"` and `"Never"` → undefined. `readConfig` does not throw on a wrong value.
- [ ] **Step 2: See them fail, write the code, see them pass.** Only digits are read as a number.
- [ ] **Step 3: Write the failing tests of the desk,** with fake timers:
  - `ask` reports `question_asked` with a new UUID and `timeoutSeconds`; without `timeoutSeconds` for `never`, which starts no timer;
  - at the end of the wait, `ask` reports `question_closed` with `timed_out`, then resolves with it; nothing happens one millisecond before;
  - `answer` reports `answered` with the reply, then resolves with it, and leaves no timer; a wrong or closed `questionId` does nothing;
  - a second `ask` is reported only once the first is closed, and its wait starts then;
  - an aborted `signal` cancels its question only, even one that waits for its turn; the next one is then asked;
  - `close` cancels the open question, reports it, and resolves those that wait as `cancelled` without reporting them; an `ask` after `close` is `cancelled` at once.
- [ ] **Step 4: See them fail, write `QuestionDesk`, see them pass.** Report first, resolve next: the core must know the end before the driver goes on.
- [ ] **Step 5: Write the failing tests of the runner and the connection:**
  - a driver that asks sends `question_asked` for its turn; `answer` reaches the desk of the turn that it names, and does nothing for an unknown turn;
  - with a timeout of `0`, `DriverTurn.ask` is undefined;
  - `stop` sends `question_closed` with `cancelled` at once, then `stopped`; a final event given while a question is open sends `question_closed` first;
  - `stopAll` resolves the question as `cancelled` and sends nothing;
  - the connection passes a `question_answer` on once welcomed.
- [ ] **Step 6: See them fail, write the code, see them pass.** Each `Turn` has its desk, closed by `#abort`, `stopAll` and before a final event in `#report`. In `#abort`, abort the controller first and close the desk next: the driver must know of the stop before its question is cancelled. `QuestionAnswerSchema` joins `CoreMessageSchema`. In `main.ts`, an undefined timeout becomes the default for the runner, which refuses the turns anyway while something is missing.
- [ ] **Step 7: Document the variable** in `dev.env.example` (commented, with its default), `docs/configuration.md`, and `compose.yaml` as `SHEPOD_QUESTION_TIMEOUT: ${SHEPOD_QUESTION_TIMEOUT:-300}`, with a line in the table "Docker Compose only".
- [ ] **Step 8:** `pnpm check`, then commit `feat: let a driver ask the user, for a time set on the agent`

### Task 3: Claude's questions

**Files:**

- Create: `packages/agent/src/drivers/claude-questions.ts`, `packages/agent/scripts/fake-api.ts`, `packages/agent/scripts/check-questions.ts`
- Modify: `packages/agent/src/drivers/{claude,claude-profile,claude-messages}.ts`, `packages/agent/scripts/check-read-only.ts`, `packages/agent/package.json`, `packages/agent/test/helpers.ts`
- Test: `packages/agent/test/drivers/claude-questions/{askUser,disallowedTools}.test.ts`, `packages/agent/test/drivers/claude/runTurn.test.ts`, `packages/agent/test/drivers/claude-profile/profileOptions.test.ts`, `packages/agent/test/drivers/claude-messages/translate.test.ts`

**Interfaces:**

- Consumes: `DriverTurn.ask`, `QuestionResult`.
- Produces:
  - `QUESTION_TOOL = "AskUserQuestion"`;
  - `disallowedTools(canAsk: boolean): string[]`: `Monitor`, `Workflow`, `CronCreate`, `ScheduleWakeup`, `EnterPlanMode`, `ExitPlanMode`, and `AskUserQuestion` when `canAsk` is false. It replaces `DISALLOWED_TOOLS`;
  - `askUser(ask: NonNullable<DriverTurn["ask"]>, token: string): CanUseTool`;
  - `profileOptions(profile, folder, canAsk: boolean)`: `AskUserQuestion` joins the tools of a `read-only` agent when `canAsk` is true.

- [ ] **Step 1: Write the failing tests of `askUser`:**
  - the questions given to `ask` have the texts of Claude's input, `multiSelect` as `isMultiple`, no `preview`, and no token in any text;
  - choices → `{ behavior: "allow", updatedInput: { ...input, answers: { "Which color?": "Red", "Which sizes?": "S, M, wide" } } }`, with the questions of the input as keys, even one that held the token;
  - a message → `updatedInput: { ...input, answers: {}, response: "Do whatever is cheapest" }`;
  - `timed_out` → `deny` with `Nobody replied in time. Decide alone with your best judgment, and say what you chose.`;
  - `cancelled` → `deny` with `The question was cancelled.` and `interrupt: true`, without which Claude Code calls the model once more after a stop;
  - any other tool → `deny` with `Nobody can approve this here.`, and `ask` is never called;
  - an input that is not a list of questions → `deny`, checked with a zod schema.
- [ ] **Step 2: See them fail, write the code, see them pass.** Before calling `ask`, wait for one `setImmediate`: the SDK may call back before the driver has read the text that comes before the question.
- [ ] **Step 3: Write the failing tests of the driver.** With `ask`: `canUseTool` is given, and the text before a question is given before it is asked. Without `ask`: no `canUseTool`, and `AskUserQuestion` is disallowed. `translate` gives no `tool_started` for `AskUserQuestion`, which the question replaces. `FakeClaudeSdk` gets `askBefore?: number`, the position of the message before which it calls `canUseTool`.
- [ ] **Step 4: See them fail, write the code, see them pass.**
- [ ] **Step 5: Write the checks with the real Claude Code.** Move `answerWith` and `startApi` from `check-read-only.ts` to `fake-api.ts`. `check:questions`, declared like `check:read-only`, fails unless:
  - the question reaches `ask`, and no request is made during a wait of 5 s;
  - the choices, the message and the end of the wait are in the next request to the API;
  - a stop during the wait, through the real `TurnRunner`, ends the turn as `stopped`, and the API receives no further request;
  - a text streamed just before the question is given before `question_asked`;
  - the `tools` of the `init` message, compared with those of a query without `canUseTool`, only gain `AskUserQuestion`;
  - `rm -rf` of a system directory that does not exist is refused.
- **Known noise:** the SDK writes the warning `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` on stderr at each turn. It is wrong for this tool, and harmless: Task 7 documents it, nothing filters it.
- [ ] **Step 6: Run** `pnpm --filter @jbwittner/shepod-agent check:questions` and `check:read-only`, the latter with `canAsk` true and the callback given. Expected: every line `ok`, exit code 0.
- [ ] **Step 7:** `pnpm check`, then commit `feat: let Claude ask the user a question`

### Task 4: Core

**Files:**

- Modify: `packages/core/src/conversations/conversations.service.ts`, `packages/core/src/agents/{agent-turns,agent-socket,registry}.ts`, `packages/core/src/api/conversations.controller.ts`, `packages/core/test/helpers.ts`, `docs/api.md`
- Test: `packages/core/test/conversations/conversations-service/{answer,list,find}.test.ts`, `packages/core/test/agents/agent-turns/answer.test.ts`, `packages/core/test/app/post-api-conversation-answer.test.ts`

**Interfaces:**

- Consumes: `AnswerRequestSchema`, `QuestionAnswer`, `ConversationPath.answer`, `ApiErrorCode.questionClosed`.
- Produces:
  - `TurnGateway.answer(agent: string, message: QuestionAnswer): boolean`, false when it cannot be sent;
  - `AgentConnection.send` also takes a `QuestionAnswer`;
  - `ConversationsService.answer(id: string, answer: AnswerRequest): Promise<void>`: resolves once the agent has closed the question as `answered`; throws `UnknownConversationError`, or `TurnRefusedError` with `question_closed` and `The agent no longer waits for this answer.`, or `InvalidAnswerError`, which the route answers with 400;
  - `POST /api/conversations/<id>/answer` → 202, 400, 404 or 409;
  - `ConversationsService.list()` and `.find()` give the state `waiting` to a conversation whose question is open. The service knows it from memory, and the store does not change: a restart of the core loses the turn, and its question with it.

- [ ] **Step 1: Write the failing tests of `ConversationsService.answer`:**
  - an open question: the gateway receives the reply; the promise waits for `question_closed`, then resolves;
  - `question_closed` with `timed_out` while the reply is on its way: refused;
  - a second answer while the first is on its way: refused, and the gateway receives only one;
  - another `questionId`, another turn, a question already closed, or no turn running: refused, nothing sent;
  - the turn completes, the connection is lost, the store fails, the turn is past the bound of waiting events, or the service closes, while a reply is on its way: refused each time, never pending;
  - choices that do not fit the question (another number of lists than of questions, or several labels where one is allowed): `InvalidAnswerError`, a new class of this file, and nothing is sent;
  - the gateway answers false: refused, and the question can still be answered;
  - an unknown conversation: `UnknownConversationError`;
  - the text received before a question is stored before it;
  - `list` and `find` give `waiting` while the question is open, `running` once it is closed, `idle` once the turn ended; the other conversations keep their state.
- [ ] **Step 2: See them fail, write the code, see them pass.** `RunningTurn` holds its open question and the reply on its way. One private method marks a turn as ended and refuses that reply; it replaces every `hasEnded = true`.
- [ ] **Step 3: Write the failing tests of the gateway** (sent to the connection that runs the turn; false for a turn unknown or on another connection, or when `send` throws) **and of the route** (the statuses above, ids in upper case, 401 without a session, 403 from another origin).
- [ ] **Step 4: See them fail, write the code, see them pass.** Add the route and the 409 code to `docs/api.md`.
- [ ] **Step 5:** `pnpm check`, then commit `feat: pass the user's answer on to the agent`

### Task 5: Front end, the logic

**Files:**

- Create: `packages/front/src/lib/{question-form,remaining-time}.ts`
- Modify: `packages/front/src/lib/{conversation-view,conversations}.ts`
- Test: `packages/front/test/question-form/{emptySelection,choose,isComplete,answersAtOnce,optionOfKey}.test.ts`, `packages/front/test/remaining-time/remainingTime.test.ts`, `packages/front/test/conversation-view/{applyEvent,openQuestion,announcementOf}.test.ts`, `packages/front/test/conversations/{answerQuestion,shownConversations}.test.ts`

**Interfaces:**

- `BlockKind.question`; `QuestionState = { open, answered, timedOut, cancelled }`; a block `{ kind: "question"; questionId: string; questions: Question[]; endsAt?: number; state: QuestionStateValue; reply?: QuestionReply }`, where `endsAt` is the event's `at` plus `timeoutSeconds`, in milliseconds.
- `openQuestion(view: ConversationView): { turnId: string; block: QuestionBlock } | undefined`.
- `emptySelection(questions: Question[]): string[][]`; `choose(selection: string[][], questions: Question[], index: number, label: string): string[][]`; `isComplete(selection: string[][]): boolean`; `answersAtOnce(questions: Question[]): boolean`, true for one question with one choice; `optionOfKey(event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">, isTyping: boolean, questions: Question[]): string | undefined`.
- `remainingTime(endsAt: number, now: number): string`.
- `shownConversations(conversations: Conversation[], isFolded: boolean): Conversation[]`: all of them, or only those that wait for an answer when the agent is folded.
- `answerQuestion(id: string, request: AnswerRequest, fetcher: Fetcher): Promise<SendResult<undefined>>`.

- [ ] **Step 1: Write the failing tests:**
  - `applyEvent`: a question opens a block; its end gives the state and the reply; a turn that ends closes an open one as `cancelled`; the other blocks stay the same objects;
  - `openQuestion`: only of the running turn, and undefined once closed;
  - `announcementOf`: `The agent asks a question.` while one is open;
  - `choose`: one choice replaces the previous one, several toggle; the selection given is not changed;
  - `optionOfKey`: `1` gives the first option when `answersAtOnce`; undefined while typing, with a modifier, or past the last option;
  - `remainingTime`: `4:59`, `1:00:00`, `0:07`, and `0:00` once past;
  - `answerQuestion`: 202 → ok; 409 → the core's words; a core that cannot be reached → the usual message; a message that is blank or too long is not sent;
  - `shownConversations`: folded, only those in the state `waiting`, in the same order.
- [ ] **Step 2: See them fail, write the code, see them pass.**
- [ ] **Step 3:** `pnpm check`, then commit `feat: read the agents' questions in the front end`

### Task 6: Front end, the screen

The mockup is the conversation screen of the [design](https://claude.ai/code/artifact/a580fa55-fdf7-4548-badc-bd18dee0a6a5) (`V6-E2`): an amber card at the bottom, with numbered choices, and the free answer below.

**Files:**

- Create: `packages/front/src/lib/components/QuestionCard.svelte`
- Modify: `packages/front/src/lib/components/{ConversationPanel,TurnView,Sidebar}.svelte`, `docs/interface.md`

**Interfaces:**

- Consumes: everything of Task 5.
- Produces: `QuestionCard` with `{ question: QuestionBlock; agent: string | undefined; onanswer: (choices: string[][]) => Promise<string | undefined> }`, which gives why the answer was refused, like `MessageInput`.

- [ ] **Step 1: `QuestionCard`.** Title `<agent> waits for your answer`, with the time left, updated each second and hidden from screen readers. One question with one choice: a click or its number answers at once. Otherwise, the choices are selected (`aria-pressed`), and a button "Answer" sends them once each question has one. At `0:00`, the card stays usable: the browser's clock may be wrong, and only `question_closed` ends the question. The buttons wait while the answer is sent, and a refusal shows in an `alert`.
- [ ] **Step 2: `ConversationPanel`.** The card is above the message bar while `openQuestion(view)` gives one, and starts empty for each `questionId`. The bar then says `…or answer in your own words`, its button "Answer", without the choice of a model, and sends a reply of kind `message`. It stays the same component, so that a refused text remains and can be sent as an ordinary message. The focus goes to the messages when the card that held it goes away, as for the stop button.
- [ ] **Step 3: `TurnView`.** The question has an amber line on its left. Below it: the reply, as a message of the user; or `Nobody answered in time: the agent decides alone.`; or `The question was closed without an answer.` While it is open, `waits for your answer` replaces `is working…`.
- [ ] **Step 4: `Sidebar`.** A conversation in the state `waiting` has an amber line and background, and `waits for your answer` instead of `running…`. It pulses softly, except with `prefers-reduced-motion`. It stays visible when its agent is folded. The lists are already read again every few seconds: nothing more is asked of the core.
- [ ] **Step 5: Check in a browser,** on the running project with a fake agent that asks, in the dark and light themes and at 375 pixels: one choice by click and by key; several questions; a free answer; the end of the wait; a stop; a page reloaded during the wait; two tabs; an answer sent once the wait is over, whose text stays; a question asked in another conversation than the one shown, folded or not.
- [ ] **Step 6:** `pnpm check`, then commit `feat: answer an agent's question from the conversation`

### Task 7: The whole path

**Files:**

- Modify: `AGENTS.md`, `docs/specs/2026-12-23-questions-design.md`, `docs/tips.md`

- [ ] **Step 1: Run the real core, the real agent and the real Claude Code** on the fake API, with `SHEPOD_QUESTION_TIMEOUT=30`: answer one question from the page, leave another one alone. Expected: the first answer, then the message about nobody, are in the requests that the fake API received.
- [ ] **Step 2: Check a wrong value:** with `SHEPOD_QUESTION_TIMEOUT=5m`, `/readyz` answers 503 with the rule, `/livez` answers 200, and the front end shows the reason.
- [ ] **Step 3: Update `AGENTS.md`:** the desk in `turns/`, `check:questions` after a change of the SDK's version, `canUseTool`, which refuses everything but a question, and the warning that the SDK writes about it. In `docs/tips.md`: `0` for an agent that runs alone. In the spec: Claude Code delivered, Codex to come.
- [ ] **Step 4:** `pnpm check`, then commit `docs: explain the agents' questions`
- [ ] **Step 5: Ask the owner** before a run with the real model, which uses their quota: it alone shows that Claude says what it chose.
