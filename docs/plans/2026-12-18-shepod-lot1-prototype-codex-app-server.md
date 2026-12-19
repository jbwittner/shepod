# Shepod V1 · Lot 1 : prototype `codex app-server` — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objectif :** savoir, preuves à l'appui, si le driver Codex de Shepod peut reposer sur `codex app-server`, et en tirer la forme de l'interface `AgentDriver`.

**Architecture :** un prototype **jetable** dans `spikes/codex-app-server/`. Un petit client JSON-RPC, testé, lance `codex app-server` sur stdio et enregistre chaque échange dans un fichier JSONL, jetons masqués. Quatre scénarios lancés contre le vrai Codex, connecté à un compte ChatGPT, vérifient chacun une question et écrivent leur verdict. Un rapport final tranche : `app-server` ou SDK Codex.

**Stack :** Node 24 LTS ou plus récent (TypeScript exécuté directement par Node, sans outil), `node:test`, `@openai/codex` **0.177.4** (épinglé), aucune autre dépendance.

**Ce plan se suffit à lui-même.** Il est écrit pour un dépôt neuf, sans le code d'origine ni la conversation qui l'a produit. Tout ce qu'il faut savoir est ci-dessous : le contexte du projet, ce que le prototype doit trancher, et la référence du protocole relevée sur la version 0.177.4. Si la spec de Shepod est présente dans le dépôt (`docs/specs/…-perimetre-v1-design.md`), elle fait foi en cas de désaccord ; son § 4 décrit ce prototype.

---

## Contexte

### Shepod en bref

Shepod (de *shepherd* et *pod* : le berger des pods) est un harness d'agents de code **pour une seule personne**, déployé chez elle sur Kubernetes ou avec Docker Compose (mêmes images dans les deux cas). Ce n'est pas un produit.

- **Un core** (Node, TypeScript) : sert le front web, garde l'état dans Postgres, relaie les conversations. Il ne détient aucun identifiant de modèle ni accès GitHub.
- **Des agents fixes**, un conteneur par agent (un pod dans son namespace sur Kubernetes, un service sur Compose), avec un disque **jetable** sur `/home/node`. Chaque agent ouvre un WebSocket sortant vers le core et fait tourner les conversations qu'on lui confie, chacune dans un worktree git.
- **Deux familles d'agents en V1 :** Claude (SDK Claude Agent) et Codex (compte ChatGPT de l'utilisateur).
- **Le front** affiche les conversations en direct : texte en flux, cartes d'outils et de commandes, questions de l'agent à l'utilisateur, fichiers montrés, consommation et quotas.

### `AgentDriver`

Dans l'agent, le code propre à chaque SDK passe derrière une interface commune, `AgentDriver`. Sa forme visée, **par session et dans les deux sens** :

- ouvrir ou reprendre une session, ce qui renvoie une poignée ;
- envoyer un message, ce qui renvoie un flux d'événements ;
- recevoir les demandes du SDK : question à l'utilisateur, appel d'un outil du harness ;
- annuler un tour ;
- supprimer la session.

Le driver déclare ses **capacités** (questions natives, sous-agents, quotas, lecture seule…). Si la reprise échoue parce que la session du SDK n'existe plus (disque perdu), le driver ouvre une nouvelle session et la conversation affiche « contexte perdu : l'agent repart de zéro ».

**Les outils du harness** que le driver doit pouvoir offrir au modèle : `show_file` (montrer un fichier du dossier de travail à l'utilisateur) et `ask_user` (poser une question, pour un SDK qui n'a pas de question native).

### Les secrets de Codex en V1

Chaque agent porte ses propres secrets, montés en fichiers sous `/run/secrets/` dans son conteneur (Secret Kubernetes ou `secrets:` de Compose). Pour Codex, le secret contient `codex_auth.json`, produit par `codex login` (session ChatGPT). Comme Codex renouvelle sa session en **réécrivant** `auth.json` et qu'un secret monté est en lecture seule, l'agent **copie** ce fichier dans son `CODEX_HOME`, sur son disque, et Codex le renouvelle ensuite sur place. D'où la question 5 ci-dessous.

### Pourquoi ce prototype

Codex peut se piloter de deux façons :

| | SDK Codex (`@openai/codex-sdk`) | `codex app-server` |
|---|---|---|
| Fonctionnement | lance `codex exec` pour chaque tour | un seul processus, JSON-RPC dans les deux sens sur stdio |
| Questions à l'utilisateur | aucune native : il faut un outil `ask_user` | `item/tool/requestUserInput` (expérimental) |
| Quotas | non | `account/rateLimits/read` et `account/rateLimits/updated` |
| Suppression d'une conversation | effacer des fichiers à la main | `thread/delete` |
| Dossier et instructions par conversation | par processus | par thread (`cwd`, `developerInstructions`) |
| Outils du harness | serveur MCP | outils dynamiques (`dynamicTools`, expérimental) ou serveur MCP |
| Stabilité | stable | marqué `[experimental]` dans le CLI |

`app-server` colle bien mieux à `AgentDriver`, mais il est expérimental. Le prototype dit si on peut s'y fier.

### Ce que le prototype doit trancher

1. **Un tour complet** passe : fichiers créés, texte en flux, `AGENTS.md` du dépôt suivi, consommation remontée.
2. **Une question native** arrive bien avec `approvalPolicy: "never"`, et la réponse est prise en compte.
3. **La reprise** d'une conversation après redémarrage du processus marche ; une session effacée du disque donne une **erreur reconnaissable**.
4. **Le contrôle** : quotas lisibles, interruption d'un tour, **deux conversations en parallèle dans un seul processus**, outils dynamiques, suppression d'une conversation.
5. **Le renouvellement de la session ChatGPT** est fait par `app-server` lui-même, dans son `CODEX_HOME`.

**Règle de décision, fixée d'avance :** `app-server` est retenu si le tour complet, la reprise, l'interruption, les threads en parallèle et le renouvellement de la session sont `ok`. Sinon, le driver Codex utilisera le SDK Codex. Une question native ou des outils dynamiques absents **ne bloquent pas** : ils se remplacent par l'outil `ask_user` et un serveur MCP local.

---

## Référence du protocole `codex app-server` (version 0.177.4)

Relevée avec `codex app-server generate-ts`. La tâche 1 régénère ces types dans `spikes/codex-app-server/schema/` : **en cas de doute, ces fichiers font foi.**

### Transport et cycle de vie

- Lancement : `codex app-server` (transport stdio par défaut). Variable d'environnement `CODEX_HOME` = dossier de configuration et de sessions de Codex (contient `auth.json` et `sessions/`).
- **Un objet JSON par ligne**, dans les deux sens. Style JSON-RPC 2.0 mais **sans le champ `"jsonrpc"`**.
  - Requête : `{ "id": 1, "method": "thread/start", "params": { … } }`
  - Réponse : `{ "id": 1, "result": { … } }` ou `{ "id": 1, "error": { "code": -32000, "message": "…" } }`
  - Notification (sans `id`) : `{ "method": "turn/started", "params": { … } }`
  - Demande du serveur au client : comme une requête, avec un `id` du serveur ; le client doit répondre avec ce même `id`.
- **Démarrage :** requête `initialize`, puis **notification** `initialized` (sans paramètres), puis les autres requêtes.
  ```ts
  type InitializeParams = { clientInfo: { name: string; title: string | null; version: string }; capabilities: InitializeCapabilities | null };
  type InitializeCapabilities = { experimentalApi: boolean; requestAttestation: boolean; requiredHumanApproval?: boolean; /* … */ };
  ```
  `experimentalApi: true` est **nécessaire** pour les questions natives et les outils dynamiques.
- Options utiles : `codex app-server --enable <FEATURE>` / `--disable <FEATURE>` (répétables).

### Requêtes du client utilisées

```ts
// thread/start → ThreadStartResponse
type ThreadStartParams = {
  model?: string | null; cwd?: string | null;
  approvalPolicy?: "untrusted" | "on-request" | "never" | { granular: {…} } | null;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access" | null;
  config?: { [key: string]: JsonValue } | null;      // surcharges de config.toml (ex. mcp_servers)
  baseInstructions?: string | null; developerInstructions?: string | null;
  ephemeral?: boolean | null;
  dynamicTools?: DynamicToolSpec[];                   // expérimental, voir plus bas
};
type ThreadStartResponse = { thread: Thread; model: string; cwd: string; instructionSources: string[]; approvalPolicy: …; sandbox: …; reasoningEffort: … | null; /* … */ };
type Thread = { id: string; sessionId: string; forkedFromId: string | null; /* … */ };  // id = UUIDv7

// thread/resume → ThreadResumeResponse (mêmes champs que ThreadStartResponse)
type ThreadResumeParams = { threadId: string; cwd?: string | null; approvalPolicy?: …; sandbox?: …; developerInstructions?: string | null; excludeTurns?: boolean; /* … */ };

// thread/delete → {}
type ThreadDeleteParams = { threadId: string };

// turn/start → { turn: Turn }
type TurnStartParams = { threadId: string; input: UserInput[]; cwd?: string | null; approvalPolicy?: …; model?: string | null; /* … */ };
type UserInput =
  | { type: "text"; text: string; text_elements: [] }
  | { type: "localImage"; path: string }
  | { type: "image"; url: string } /* … */;

// turn/interrupt → {}
type TurnInterruptParams = { threadId: string; turnId: string };

// account/read → { account: Account | null; userId: string | null; requiresOpenaiAuth: boolean }
type GetAccountParams = { refreshToken?: boolean };   // true = renouvellement forcé de la session
type Account = { type: "chatgpt"; email: string | null; planType: …; workspaceName: string | null } | { type: "apiKey" } | /* … */;

// account/rateLimits/read → { rateLimits: RateLimitSnapshot, … } (vérifier dans schema/v2/GetAccountRateLimitsResponse.ts)
type RateLimitSnapshot = { limitId: string | null; limitName: string | null; primary: RateLimitWindow | null; secondary: RateLimitWindow | null; planType: … | null; rateLimitReachedType: … | null; /* … */ };
type RateLimitWindow = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };

// experimentalFeature/list → liste des fonctions expérimentales (forme : schema/v2/)
```

Autres méthodes existantes, non utilisées ici : `thread/fork`, `thread/archive`, `thread/list`, `thread/read`, `thread/turns/list`, `thread/items/list`, `turn/steer`, `model/list`, `skills/list`, `config/read`, `command/exec`, `fs/*`, `gitDiffToRemote`…

### Demandes du serveur au client

| Méthode | Quand | Réponse attendue |
|---|---|---|
| `item/tool/requestUserInput` | le modèle pose une question (expérimental) | `{ answers: { [questionId]: { answers: string[] } } }` |
| `item/tool/call` | le modèle appelle un outil dynamique | `{ contentItems: [{ type: "inputText", text: string }], success: boolean }` |
| `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `execCommandApproval`, `applyPatchApproval` | demandes d'approbation : ne doivent **pas** arriver avec `approvalPolicy: "never"` | répondre une erreur et le consigner |
| `mcpServer/elicitation/request` | un serveur MCP demande une saisie | non utilisé |
| `account/chatgptAuthTokens/refresh` | seulement en mode où le client fournit les jetons | ne doit **pas** arriver ici |

```ts
type ToolRequestUserInputParams = { threadId: string; turnId: string; itemId: string; questions: ToolRequestUserInputQuestion[]; isBlocking: boolean; autoResolutionMs: number | null };
type ToolRequestUserInputQuestion = { id: string; header: string; question: string; isOther: boolean; isSecret: boolean; options: { label: string; description: string }[] | null };
type DynamicToolCallParams = { threadId: string; turnId: string; callId: string; namespace: string | null; tool: string; arguments: JsonValue };
type DynamicToolSpec = { type: "function"; name: string; description: string; inputSchema: JsonValue; outputSchema?: JsonValue; deferLoading?: boolean } | { type: "namespace"; /* … */ };
```

### Notifications utiles

| Méthode | Paramètres | Usage pour Shepod |
|---|---|---|
| `thread/started` | `{ thread }` | — |
| `turn/started` | `{ threadId, turn }` | début du tour |
| `turn/completed` | `{ threadId, turn }` ; `turn.status` : `"completed" \| "interrupted" \| "failed" \| "inProgress"` | fin du tour |
| `item/started`, `item/completed` | `{ item: ThreadItem, threadId, turnId, startedAtMs \| completedAtMs }` | cartes d'outils, de commandes, de fichiers |
| `item/agentMessage/delta` | `{ threadId, turnId, itemId, delta }` | texte en flux |
| `item/reasoning/summaryTextDelta`, `item/reasoning/textDelta` | deltas du raisonnement | facultatif |
| `item/commandExecution/outputDelta` | sortie d'une commande | carte de commande |
| `turn/diff/updated`, `turn/plan/updated` | diff et plan du tour | facultatif |
| `thread/tokenUsage/updated` | `{ threadId, turnId, tokenUsage: { total, last, modelContextWindow } }` ; détail : `totalTokens, inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens` | consommation |
| `account/rateLimits/updated` | `{ rateLimits: RateLimitSnapshot }` (partiel : fusionner avec la dernière lecture) | quotas |
| `account/updated` | compte modifié | renouvellement |
| `thread/deleted` | `{ threadId }` | suppression |
| `error` | `{ error: { message, codexErrorInfo, additionalDetails }, willRetry, threadId, turnId }` | erreur de tour |
| `serverRequest/resolved` | une demande du serveur est close | — |

**Types d'éléments** (`ThreadItem.type`) : `userMessage`, `agentMessage` (`text`), `reasoning` (`summary`, `content`), `plan`, `commandExecution` (`command`, `cwd`, …), `fileChange` (`changes`, `status`), `mcpToolCall` (`server`, `tool`, `arguments`, `status`), `dynamicToolCall` (`tool`, `arguments`, `status`, `contentItems`, `success`), `collabAgentToolCall` et `subAgentActivity` (sous-agents), `webSearch`, `imageView`, `contextCompaction`…

---

## Organisation des fichiers

```
spikes/codex-app-server/
  package.json          dépendance @openai/codex 0.177.4, scripts
  README.md             but, connexion, lancement
  schema/               types générés par codex app-server generate-ts (référence, non importés)
  rpc.ts                client JSON-RPC (tâche 2)
  rpc.test.ts           tests du client et de l'outillage (tâches 2 et 3)
  scenario.ts           outillage commun des scénarios (tâche 3)
  scenarios/
    01-tour.ts          tâche 3
    02-question.ts      tâche 4
    03-controle.ts      tâche 5
    04-session.ts       tâche 6
  transcripts/          échanges enregistrés, un fichier JSONL par scénario (commités)
  results/              verdicts, un fichier JSON par scénario (commités)
  RESULTATS.md          rapport et décision (tâche 7)
  .codex-home/          CODEX_HOME du prototype : session ChatGPT (ignoré par git)
  work/                 dépôts git de travail créés par les scénarios (ignoré par git)
```

## Contraintes globales

- Le prototype est **jetable** : il vit dans `spikes/`, et aucun code de la suite du projet ne l'importe. Ce qui reste : `RESULTATS.md`, `transcripts/` et `results/`.
- `@openai/codex` est épinglé **exactement** à `0.177.4`, la version dont la référence ci-dessus est tirée. Ne pas le mettre à jour pendant le lot.
- Pas de champ `"jsonrpc"` dans les messages. `initialize` puis la notification `initialized` avant toute autre requête.
- **Secrets :**
  - la connexion ChatGPT est faite **par l'utilisateur** (tâche 1, étape 5) dans `.codex-home/`, ignoré par git ;
  - l'exécutant n'affiche jamais le contenu d'`auth.json` ;
  - toute transcription et tout résultat passe par `redact` (tâche 2), qui masque les jetons **et l'adresse e-mail** du compte ;
  - la tâche 7 vérifie l'absence de fuite avant le dernier commit.
- Les scénarios lancent de **vrais tours Codex** sur le quota ChatGPT de l'utilisateur : garder des consignes courtes.
- TypeScript exécuté par Node : imports avec l'extension `.ts`, `import type` pour les types, pas d'`enum` ni de propriétés de paramètres de constructeur, pas de `namespace`.
- Textes, messages d'erreur et rapport en français.
- Commits petits, un par tâche, messages au format `type: message` en français.

## Review Focus

1. **Un jeton ou l'e-mail qui fuit** dans une transcription ou un résultat (réponse d'`account/read`, lecture d'`auth.json` au scénario 4) : `redact` masque (tâche 2), la tâche 7 vérifie par recherche de motifs.
2. **Une notification d'un autre thread prise pour celle du tour en cours** quand deux threads tournent dans le même processus : `collectTurn` filtre par `threadId` et `turnId` (test de la tâche 3, scénario parallèle de la tâche 5).
3. **Une demande serveur jamais répondue** (approbation inattendue malgré `approvalPolicy: "never"`) qui bloque le tour sans fin : le client répond une erreur à toute demande sans gestionnaire, et chaque tour a un délai maximal (tâches 2 et 3).
4. **Un `app-server` qui meurt en plein tour** : les requêtes en attente sont rejetées tout de suite avec une erreur claire au lieu d'attendre leur délai (test de la tâche 2).
5. **Un scénario qui « réussit » sans avoir rien vérifié** (notification attendue jamais reçue) : chaque contrôle écrit explicitement `ok`, `ko` ou `absent`, et « absent » n'est jamais compté comme `ok` (tâche 3).

---

### Tâche 1 : squelette du prototype

Le dépôt existe déjà (créé par l'utilisateur) et contient ce plan.

**Fichiers :**
- Créer ou compléter : `package.json` (racine), `.gitignore`
- Créer : `spikes/codex-app-server/package.json`, `spikes/codex-app-server/README.md`, `spikes/codex-app-server/schema/`

**Interfaces :**
- Produit : `spikes/codex-app-server/node_modules/.bin/codex` (binaire Codex 0.177.4) et `spikes/codex-app-server/.codex-home/auth.json` (session ChatGPT).

- [ ] **Étape 1 : prérequis.** Run : `node --version` → `v24` ou plus. Run : `pnpm --version` ; s'il manque, utiliser `npm` partout où ce plan dit `pnpm`.
- [ ] **Étape 2 : racine du dépôt.** Si `package.json` n'existe pas : `{ "name": "shepod", "private": true, "type": "module", "engines": { "node": ">=24" } }`. Ajouter à `.gitignore` : `node_modules/`, `spikes/codex-app-server/.codex-home*/`, `spikes/codex-app-server/work/`.
- [ ] **Étape 3 : paquet du prototype.** `spikes/codex-app-server/package.json` : `"name": "codex-app-server-spike"`, `"private": true`, `"type": "module"`, `"dependencies": { "@openai/codex": "0.177.4" }` (version exacte, sans `^`), `"scripts": { "test": "node --test rpc.test.ts" }`. Puis `pnpm install` dans ce dossier.
- [ ] **Étape 4 : vérifier Codex et générer les types.**

  Run : `npx codex --version` → `codex-cli 0.177.4`.

  Run : `npx codex app-server generate-ts --out schema`

  Expected : `schema/ClientRequest.ts`, `schema/ServerRequest.ts`, `schema/ServerNotification.ts`, `schema/ClientNotification.ts` et `schema/v2/` existent. Contrôle rapide de cohérence avec la référence ci-dessus : `grep -c '"method": "thread/start"' schema/ClientRequest.ts` → `1`.
- [ ] **Étape 5 : connexion ChatGPT, faite par l'utilisateur.** L'exécutant s'arrête et demande à l'utilisateur de lancer lui-même, dans `spikes/codex-app-server/` :

  ```bash
  CODEX_HOME="$PWD/.codex-home" npx codex login
  ```

  Sans navigateur sur la machine, voir `npx codex login --help` pour la connexion par code. Expected : `test -f .codex-home/auth.json` réussit. L'exécutant n'ouvre pas ce fichier.
- [ ] **Étape 6 : `README.md` du prototype.** Son but (les cinq questions de « Ce que le prototype doit trancher »), qu'il est jetable, la connexion de l'étape 5, et la commande de chaque scénario (`node scenarios/0X-….ts`).
- [ ] **Étape 7 : commit.** Vérifier d'abord : `git status --short` ne liste rien sous `.codex-home` ni `work`.

  ```bash
  git add .gitignore package.json spikes/codex-app-server/package.json spikes/codex-app-server/README.md spikes/codex-app-server/schema spikes/codex-app-server/pnpm-lock.yaml   # ou package-lock.json avec npm
  git commit -m "chore: squelette du prototype codex app-server"
  ```

### Tâche 2 : client JSON-RPC sur stdio

**Fichiers :**
- Créer : `spikes/codex-app-server/rpc.ts`
- Test : `spikes/codex-app-server/rpc.test.ts`

**Interfaces :**
- Produit :

  ```ts
  export type TranscriptEntry = { t: number; dir: "out" | "in"; msg: unknown };
  export type Io = { stdin: NodeJS.WritableStream; stdout: NodeJS.ReadableStream };
  export class RpcError extends Error { code: number; method: string }
  export class AppServerClient {
    constructor(io: Io, onTranscript?: (e: TranscriptEntry) => void);
    static spawn(opts: { codexBin: string; codexHome: string; transcriptPath: string; extraArgs?: string[] }): AppServerClient;
    request<R>(method: string, params: unknown, timeoutMs?: number): Promise<R>; // 30_000 ms par défaut
    notify(method: string, params?: unknown): void;
    onNotification(method: string, handler: (params: any, method: string) => void): void; // "*" = toutes
    onServerRequest(method: string, handler: (params: any) => unknown | Promise<unknown>): void;
    readonly exited: Promise<number | null>;
    close(): Promise<void>;
  }
  export function redact(msg: unknown): unknown;
  ```

- [ ] **Étape 1 : écrire les tests qui échouent**, avec deux `PassThrough` à la place du processus (`node:stream`), dans `rpc.test.ts` (`node:test` et `node:assert/strict`) :
  - `request associe la réponse par id, même dans le désordre` : deux requêtes ; le test lit les deux lignes écrites, vérifie qu'elles n'ont **pas** de champ `jsonrpc`, puis répond `{id:2,result:"b"}` avant `{id:1,result:"a"}` → les promesses donnent `"a"` et `"b"`.
  - `notify écrit un message sans id` : `notify("initialized")` → la ligne écrite vaut exactement `{"method":"initialized"}`.
  - `une réponse d'erreur rejette avec RpcError` : `{id:1,error:{code:-32000,message:"nope"}}` en réponse à `thread/start` → `RpcError` avec `code === -32000`, `method === "thread/start"`, et un `message` qui contient `thread/start` et `nope`.
  - `le délai dépassé rejette, la réponse tardive est ignorée` : `timeoutMs: 20` → rejet avec le message `délai dépassé : thread/start` ; une réponse arrivée ensuite ne lève rien.
  - `les notifications vont au gestionnaire de la méthode et à "*"` : les deux gestionnaires reçoivent les paramètres ; `"*"` reçoit aussi le nom de la méthode.
  - `une demande serveur reçoit la réponse du gestionnaire` : `{id:"s1",method:"item/tool/requestUserInput",params:{q:1}}` → le client écrit `{id:"s1",result:<valeur du gestionnaire>}` ; un gestionnaire qui lève `Error("x")` → `{id:"s1",error:{code:-32000,message:"x"}}`.
  - `une demande serveur sans gestionnaire reçoit l'erreur -32601`.
  - `un message coupé en deux morceaux est lu une seule fois`.
  - `la fin du flux rejette les requêtes en attente` : terminer `stdout` → rejet avec le message `app-server arrêté pendant : turn/start`.
  - `redact masque les jetons et l'e-mail` : `redact({tokens:{access_token:"eyJabc",refresh_token:"r"},nested:{apiKey:"k"},account:{email:"a@b.c"},list:["eyJxyz"]})` → `access_token`, `refresh_token`, `apiKey`, `email` et l'élément de `list` valent `"[masqué]"` ; l'objet d'origine n'est pas modifié.
  - `la transcription reçoit les messages masqués, dans les deux sens` : une requête et sa réponse donnent deux entrées, `dir` `"out"` puis `"in"`, avec les valeurs sensibles masquées.
- [ ] **Étape 2 : lancer les tests.** Run : `pnpm test` dans `spikes/codex-app-server`. Expected : FAIL (`rpc.ts` introuvable).
- [ ] **Étape 3 : implémenter `rpc.ts`.**
  - Lecture ligne par ligne, avec un tampon pour les lignes partielles. Une ligne qui n'est pas du JSON va dans la transcription sous la forme `{ nonJson: "<ligne>" }` et est ignorée.
  - Ids entiers croissants à partir de 1. Distinguer un message entrant ainsi : `id` et `method` → demande du serveur ; `id` sans `method` → réponse ; `method` sans `id` → notification.
  - `redact` : copie profonde ; masque la valeur des clés `access_token`, `refresh_token`, `id_token`, `accessToken`, `refreshToken`, `idToken`, `apiKey`, `api_key`, `token`, `email`, et toute chaîne qui commence par `eyJ`.
  - `spawn` lance `codexBin` avec les arguments `["app-server", ...extraArgs]`, `env: { ...process.env, CODEX_HOME: codexHome }`, `stdio: ["pipe", "pipe", "inherit"]`, et **ajoute** chaque entrée de transcription en JSONL à `transcriptPath` (dossier créé au besoin). `exited` se résout au code de sortie. `close()` ferme stdin puis attend `exited` ; après 5 s, `SIGTERM`.
- [ ] **Étape 4 : relancer les tests.** Expected : PASS, 11 tests.
- [ ] **Étape 5 : commit.**

  ```bash
  git add spikes/codex-app-server/rpc.ts spikes/codex-app-server/rpc.test.ts
  git commit -m "feat: client JSON-RPC pour codex app-server"
  ```

### Tâche 3 : outillage des scénarios et scénario 1 « tour complet »

**Fichiers :**
- Créer : `spikes/codex-app-server/scenario.ts`, `spikes/codex-app-server/scenarios/01-tour.ts`
- Test : ajouter à `spikes/codex-app-server/rpc.test.ts` les tests de `collectTurn` et de `Checks`

**Interfaces :**
- Consomme : `AppServerClient`, `RpcError` (tâche 2).
- Produit :

  ```ts
  export const SPIKE_DIR: string;      // dossier spikes/codex-app-server (depuis import.meta.dirname)
  export const CODEX_BIN: string;      // SPIKE_DIR/node_modules/.bin/codex
  export const CODEX_HOME: string;     // SPIKE_DIR/.codex-home
  export async function startClient(name: string, opts?: { codexHome?: string; extraArgs?: string[] }): Promise<AppServerClient>;
  export function makeWorkRepo(name: string): string;
  export type TurnResult = { status: string; turnId: string; text: string; methods: string[]; itemTypes: string[]; notifications: { method: string; params: any }[] };
  export function collectTurn(client: AppServerClient, threadId: string, input: string, opts?: { timeoutMs?: number; onItemStarted?: (item: any, turnId: string) => void }): Promise<TurnResult>;
  export class Checks {
    constructor(name: string);
    ok(label: string, condition: boolean, detail?: unknown): void;
    absent(label: string, detail?: unknown): void;
    note(label: string, detail: unknown): void;
    save(): void;
  }
  ```

  - `startClient` : `AppServerClient.spawn` avec la transcription `transcripts/<name>.jsonl` (ajout : plusieurs clients d'un même scénario partagent le fichier), puis `initialize` avec `{ clientInfo: { name: "shepod-spike", title: null, version: "0" }, capabilities: { experimentalApi: true, requestAttestation: false } }`, puis `notify("initialized")`. Enregistre un gestionnaire qui répond une erreur aux demandes d'approbation (liste dans la référence) et les note sur la sortie d'erreur.
  - `makeWorkRepo` : (re)crée `work/<name>`, `git init -b main`, écrit `AGENTS.md` = `Termine chaque réponse par une ligne contenant exactement MARQUEUR-AGENTS.`, configure `user.name` / `user.email` locaux (`spike` / `spike@example.invalid`) et fait un commit. Renvoie le chemin absolu.
  - `collectTurn` : envoie `turn/start { threadId, input: [{ type: "text", text: input, text_elements: [] }] }`, récupère `turnId` dans la réponse (`turn.id`), puis accumule les notifications qui portent **ce** `threadId` et **ce** `turnId`, jusqu'à `turn/completed`. `text` = concaténation des `item/agentMessage/delta` ; `itemTypes` = les `item.type` des `item/started`. Délai par défaut : 300 000 ms. Les notifications arrivées entre l'envoi et la réponse de `turn/start` ne doivent pas être perdues : les mettre en tampon et les filtrer une fois le `turnId` connu.
  - `Checks.save()` : écrit `results/<name>.json` = `[{ label, verdict: "ok" | "ko" | "absent" | "note", detail }]` (passé par `redact`), affiche une ligne par contrôle, et met `process.exitCode = 1` s'il y a au moins un `ko`.

- [ ] **Étape 1 : écrire les tests qui échouent** :
  - `collectTurn ignore les notifications d'un autre thread` : un faux client (deux `PassThrough`) ; après `turn/start`, émettre un `item/agentMessage/delta` du thread `B`, puis un du thread `A` avec `delta: "ici"`, puis `turn/completed` de `A` → `text === "ici"`.
  - `collectTurn garde les notifications arrivées avant la réponse de turn/start`.
  - `collectTurn rejette après le délai` avec `timeoutMs: 20`.
  - `Checks distingue ok, ko et absent` : `ok("a", true)`, `absent("b")`, `save()` → le fichier contient les verdicts `ok` et `absent`, et `process.exitCode` n'est pas 1 ; avec `ok("c", false)` en plus → `process.exitCode === 1` (le remettre à 0 en fin de test).
- [ ] **Étape 2 : lancer les tests.** Expected : FAIL.
- [ ] **Étape 3 : implémenter `scenario.ts`.**
- [ ] **Étape 4 : relancer les tests.** Expected : PASS.
- [ ] **Étape 5 : écrire `scenarios/01-tour.ts`.** `startClient("01")` ; `thread/start` avec `cwd` = `makeWorkRepo("01")`, `approvalPolicy: "never"`, `sandbox: "workspace-write"`, `developerInstructions: "Tu es un agent de Shepod. Réponds en français."` ; puis `collectTurn` avec : « Crée le fichier hello.txt contenant le mot bonjour, puis dis en une phrase ce que tu as fait. » Contrôles :
  - `tour terminé` : `status === "completed"` ;
  - `fichier créé` : `work/01/hello.txt` contient `bonjour` ;
  - `texte en flux` : au moins un `item/agentMessage/delta` ;
  - `AGENTS.md suivi` : le texte contient `MARQUEUR-AGENTS` **et** `instructionSources` de la réponse de `thread/start` contient un chemin qui finit par `AGENTS.md` (deux contrôles séparés) ;
  - `consommation` : au moins un `thread/tokenUsage/updated` (sinon `absent`) ; `detail` = le dernier `tokenUsage` ;
  - `note` `éléments du tour` : `itemTypes` et la liste des `methods` reçues, pour la correspondance avec les événements de Shepod.

  Terminer par `client.close()` et `checks.save()`.
- [ ] **Étape 6 : lancer le scénario.** Run : `node scenarios/01-tour.ts`. Expected : aucun `ko` ; `transcripts/01.jsonl` et `results/01.json` existent.
- [ ] **Étape 7 : commit.**

  ```bash
  git add spikes/codex-app-server/scenario.ts spikes/codex-app-server/rpc.test.ts spikes/codex-app-server/scenarios/01-tour.ts spikes/codex-app-server/transcripts/01.jsonl spikes/codex-app-server/results/01.json
  git commit -m "feat: scénario 1 du prototype, tour complet"
  ```

### Tâche 4 : scénario 2 « question, reprise, session perdue »

**Fichiers :**
- Créer : `spikes/codex-app-server/scenarios/02-question.ts`

**Interfaces :**
- Consomme : `startClient`, `makeWorkRepo`, `collectTurn`, `Checks`, `CODEX_HOME` (tâche 3).

- [ ] **Étape 1 : la question.**
  - `note` `fonctions expérimentales` : résultat d'`experimentalFeature/list`.
  - Gestionnaire `item/tool/requestUserInput` : garder les paramètres reçus et répondre `{ answers: { [q.id]: { answers: ["bleu"] } } }` pour chaque question.
  - `thread/start` comme au scénario 1 (`cwd` = `makeWorkRepo("02")`, `approvalPolicy: "never"`), puis le tour : « Avant d'agir, utilise l'outil request_user_input pour me demander quelle couleur je préfère, avec les options rouge et bleu. Écris ensuite la couleur choisie dans couleur.txt. »
  - Contrôles : `question native reçue avec approvalPolicy never` ; `réponse prise en compte` (`work/02/couleur.txt` contient `bleu`) ; `note` `forme de la question` = les paramètres reçus (`header`, `question`, `options`, `isOther`, `isSecret`, `isBlocking`).
  - **Si la question n'arrive pas :** chercher dans `experimentalFeature/list` une fonction liée à `request_user_input` ou à la saisie utilisateur ; s'il y en a une, refaire un essai avec `startClient("02", { extraArgs: ["--enable", "<nom>"] })` et consigner le résultat des deux essais. Ne pas chercher plus loin : le rapport dira « absent ».
- [ ] **Étape 2 : la reprise.** `client.close()` ; `startClient("02")` (nouveau processus) ; `thread/resume { threadId, cwd }` ; puis `collectTurn` : « Quelle couleur ai-je choisie ? Réponds en un mot. » Contrôle `reprise après redémarrage` : le texte contient `bleu`. Si la question de l'étape 1 était absente, utiliser à la place un tour « Retiens le mot pastèque. » puis « Quel mot devais-tu retenir ? ».
- [ ] **Étape 3 : la session perdue.** `client.close()` ; supprimer sous `CODEX_HOME/sessions/` (récursivement) tout fichier dont le nom contient le `threadId` — si aucun nom ne le contient, prendre les fichiers dont le **contenu** le contient (`grep -rl`) ; `note` `fichiers supprimés` = leurs chemins relatifs ; `startClient("02")` ; `thread/resume { threadId }`. Contrôle `session perdue détectée` : la requête est rejetée ; `detail` = `code` et `message` du `RpcError`. Le driver s'en servira pour reconnaître une session perdue.
- [ ] **Étape 4 : lancer.** Run : `node scenarios/02-question.ts`. Expected : `results/02.json` existe. Un `ko` ou un `absent` sur la question est un **résultat** pour le rapport, pas un échec à corriger.
- [ ] **Étape 5 : commit** du scénario, de `transcripts/02.jsonl` et de `results/02.json`. Message : `feat: scénario 2 du prototype, question native et reprise`.

### Tâche 5 : scénario 3 « contrôle du tour et outils du harness »

**Fichiers :**
- Créer : `spikes/codex-app-server/scenarios/03-controle.ts`

**Interfaces :**
- Consomme : les mêmes que la tâche 4.

- [ ] **Étape 1 : quotas.** `account/rateLimits/read` → contrôle `quotas lisibles` (la réponse contient au moins une fenêtre `primary` ou `secondary`), `detail` = la réponse. Pendant tout le scénario, compter les `account/rateLimits/updated` → contrôle `quotas poussés pendant un tour` en fin de scénario (sinon `absent`).
- [ ] **Étape 2 : interruption.** `thread/start` (`makeWorkRepo("03a")`), puis `collectTurn` avec « Exécute la commande sleep 60, puis réponds fini. » et `onItemStarted` : au premier élément de type `commandExecution`, envoyer `turn/interrupt { threadId, turnId }` et noter l'heure. Contrôle `interruption` : `status === "interrupted"` et moins de 10 s entre l'envoi et `turn/completed`.
- [ ] **Étape 3 : deux threads dans le même processus.** Deux `thread/start` (`makeWorkRepo("03b")` et `makeWorkRepo("03c")`), puis deux `collectTurn` lancés **en même temps** avec `Promise.all` : « Crée a.txt contenant AAA » et « Crée b.txt contenant BBB ». Contrôles `threads en parallèle` : les deux tours sont `completed` ; `work/03b/a.txt` et `work/03c/b.txt` existent, et pas l'inverse ; le texte du premier ne contient pas `BBB`, celui du second pas `AAA`.
- [ ] **Étape 4 : outils dynamiques.** `thread/start` (`makeWorkRepo("03d")`) avec :

  ```ts
  dynamicTools: [{
    type: "function",
    name: "show_file",
    description: "Montre un fichier du dossier de travail à l'utilisateur.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
  }]
  ```

  Gestionnaire `item/tool/call` : garder les paramètres, répondre `{ contentItems: [{ type: "inputText", text: "Fichier affiché : " + arguments.path }], success: true }`. Tour : « Crée note.md contenant un titre, puis montre-le moi avec l'outil show_file. » Contrôles : `outil dynamique appelé` (`detail` = paramètres reçus, dont `tool` et `arguments`) ; `élément dynamicToolCall` (un `item/started` de type `dynamicToolCall`, sinon `absent`).

  Si `thread/start` refuse `dynamicTools` ou si l'outil n'est jamais appelé : consigner l'erreur, et `note` `outils du harness` = « à faire au lot 3 avec un serveur MCP local déclaré dans `config.mcp_servers` du thread ». Ne pas l'implémenter ici.
- [ ] **Étape 5 : sous-agents (observation).** Si une notification ou un élément de type `subAgentActivity` ou `collabAgentToolCall` est apparu pendant le scénario, le `note`r. Ne rien provoquer exprès.
- [ ] **Étape 6 : suppression.** `thread/delete` sur le thread de l'étape 4. Contrôles : `thread supprimé` (la requête réussit) ; `notification thread/deleted` (sinon `absent`) ; `plus de fichiers` (aucun fichier sous `CODEX_HOME/sessions/` dont le nom ou le contenu contient le `threadId`) ; `reprise refusée` (`thread/resume` rejette).
- [ ] **Étape 7 : lancer.** Run : `node scenarios/03-controle.ts`. Expected : `results/03.json` existe.
- [ ] **Étape 8 : commit** du scénario, de `transcripts/03.jsonl` et de `results/03.json`. Message : `feat: scénario 3 du prototype, quotas, interruption, parallélisme, outils, suppression`.

### Tâche 6 : scénario 4 « renouvellement de la session ChatGPT »

**Fichiers :**
- Créer : `spikes/codex-app-server/scenarios/04-session.ts`

**Interfaces :**
- Consomme : `startClient`, `Checks`, `CODEX_HOME`.

Ce scénario passe **en dernier** : il renouvelle la session, ce qui peut invalider toute copie plus ancienne d'`auth.json`.

- [ ] **Étape 1 : empreinte avant.** Lire `CODEX_HOME/auth.json` dans le scénario, **sans jamais l'afficher ni l'écrire ailleurs**. En tirer une empreinte : `last_refresh` s'il existe, la date de modification du fichier, la liste des clés de premier niveau, et pour chaque chaîne de `tokens` les 8 premiers caractères de son SHA-256.
- [ ] **Étape 2 : renouvellement forcé.** `startClient("04")` ; noter toute notification `account/updated` et toute demande `account/chatgptAuthTokens/refresh` ; `account/read { refreshToken: true }` (`note` = la réponse, masquée par `redact`) ; puis un court tour dans `makeWorkRepo("04")` : « Réponds ok. »
- [ ] **Étape 3 : empreinte après**, calculée comme à l'étape 1. Contrôles :
  - `compte ChatGPT` : `account.type === "chatgpt"` ;
  - `app-server renouvelle lui-même` : `last_refresh` a avancé, ou l'empreinte du jeton d'accès a changé ;
  - `fichier réécrit sur place` : `auth.json` est au même chemin, toujours du JSON valide avec les mêmes clés de premier niveau, et le tour est `completed` ;
  - `pas de demande de jetons au client` : aucune `account/chatgptAuthTokens/refresh` reçue ;
  - `note` `empreintes` = avant et après (empreintes seulement).
- [ ] **Étape 4 : l'ancienne copie est-elle encore valide ?** C'est ce qui se passe quand le disque d'un agent est perdu et qu'il réimporte un Secret plus ancien que le dernier renouvellement.
  - À l'étape 1, **avant** `startClient("04")`, copier `auth.json` tel quel dans `SPIKE_DIR/.codex-home-ancien/auth.json` (déjà ignoré par git grâce au motif `.codex-home*/`), sans l'afficher.
  - Ici, **après** l'étape 3 et la fermeture du client : `startClient("04", { codexHome: <ce dossier> })`, puis `account/read { refreshToken: true }`.
  - Contrôle `ancienne copie refusée après renouvellement` : la requête échoue ou renvoie un compte absent (`ok`) ; elle réussit (`ko`, et `note` : les anciennes copies restent valides, la spec peut être assouplie). `detail` = l'erreur, passée par `redact`.
  - Attention : si l'ancienne copie est acceptée, ce renouvellement peut à son tour périmer `.codex-home/`. C'est pourquoi cette étape vient en dernier. Prévenir l'utilisateur qu'il devra peut-être refaire la connexion de la tâche 1.
  - Supprimer `.codex-home-ancien/` à la fin.
- [ ] **Étape 5 : lancer.** Run : `node scenarios/04-session.ts`. Expected : `results/04.json` existe.
- [ ] **Étape 6 : commit** du scénario, de `transcripts/04.jsonl` et de `results/04.json`. Message : `feat: scénario 4 du prototype, renouvellement de la session ChatGPT`.

### Tâche 7 : rapport et décision

**Fichiers :**
- Créer : `spikes/codex-app-server/RESULTATS.md`
- Modifier, s'il est dans le dépôt : la spec de Shepod (§ 4 « L'agent et `AgentDriver` » et § 5 « La session ChatGPT de Codex »)

- [ ] **Étape 1 : vérifier qu'aucun secret ne fuit.**

  Run :

  ```bash
  grep -rnE 'eyJ[A-Za-z0-9_-]{10,}|"(access|refresh|id)_token": *"[^[]|"email": *"[^[]' spikes/codex-app-server/transcripts spikes/codex-app-server/results
  ```

  Expected : aucune ligne. Sinon : corriger `redact`, relancer les scénarios concernés, et **réécrire l'historique** des commits fautifs avant tout push (prévenir l'utilisateur).
- [ ] **Étape 2 : écrire `RESULTATS.md`** selon ce modèle :

  ```markdown
  # Prototype codex app-server : résultats

  Codex 0.177.4 · <date> · compte ChatGPT <type de plan>

  ## Décision
  <app-server | SDK Codex>, parce que <une phrase qui applique la règle de décision>.

  ## Verdicts
  | Question | Contrôle | Verdict | Preuve |
  | 1. Tour complet | tour terminé | ok | transcripts/01.jsonl, results/01.json |
  | … une ligne par contrôle des quatre scénarios … |

  ## Correspondance avec les événements de Shepod
  | Événement Shepod | Source app-server |
  | texte en flux | item/agentMessage/delta |
  | commande | item/started|completed de type commandExecution, item/commandExecution/outputDelta |
  | fichier modifié | fileChange |
  | outil du harness | dynamicToolCall + item/tool/call (ou mcpToolCall) |
  | question | item/tool/requestUserInput (ou outil ask_user) |
  | consommation | thread/tokenUsage/updated |
  | quotas | account/rateLimits/read + account/rateLimits/updated |
  | sous-agents | subAgentActivity, collabAgentToolCall (si observés) |
  | erreur | error, turn.status failed |
  | fin de tour | turn/completed |

  ## Conséquences pour AgentDriver
  - Capacités constatées : questions natives, quotas, sous-agents, suppression, interruption, threads en parallèle.
  - Demandes du SDK à gérer : <liste et forme>.
  - Session perdue : <code et message d'erreur de thread/resume>.
  - Session ChatGPT : <qui renouvelle, où, précautions>.

  ## Surprises et limites
  <fonctions expérimentales nécessaires, comportements inattendus, risques de la version épinglée>
  ```

  Remplir la décision **en appliquant la règle** de « Ce que le prototype doit trancher », sans la réinterpréter. Si un contrôle bloquant est `absent` plutôt que `ko`, le dire et le compter comme non `ok`.
- [ ] **Étape 3 : reporter la décision dans la spec,** si elle est dans le dépôt. § 4 : remplacer « S'il réussit… S'il échoue… » par le choix fait et un lien vers `RESULTATS.md`. § 5 : ne garder que le paragraphe Codex qui correspond au choix. Sinon, indiquer en tête de `RESULTATS.md` que la spec reste à mettre à jour.
- [ ] **Étape 4 : commit.**

  ```bash
  git add spikes/codex-app-server/RESULTATS.md docs
  git commit -m "docs: résultats du prototype codex app-server et choix du driver Codex"
  ```

---

## Après ce lot

Le lot 2 (le socle de bout en bout : core, agent avec le driver Claude, front) part de la forme d'`AgentDriver` décrite dans `RESULTATS.md`. Les transcriptions de `spikes/codex-app-server/transcripts/` servent de base aux tests de conformité du driver Codex au lot 3 : ils rejouent des échanges réels enregistrés au lieu de simuler le SDK à la main.
