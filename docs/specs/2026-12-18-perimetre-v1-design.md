# Shepod V1, dans un dépôt neuf

18 décembre 2026 · design · validé dans la conversation. Réécrit après la décision de **repartir d'un dépôt neuf en tout TypeScript**.

> Schéma d'architecture : [`docs/images/v1-architecture.png`](../images/v1-architecture.png) (source modifiable : `v1-architecture.svg`).
>
> Plan du premier lot : [`docs/plans/2026-12-18-shepod-lot1-prototype-codex-app-server.md`](../plans/2026-12-18-shepod-lot1-prototype-codex-app-server.md).

## Intention

**Shepod** (de *shepherd* et *pod* : le berger des pods) est le nom du harness. Il sert **à une seule personne**. Ce n'est pas un produit, et il n'a pas d'autres utilisateurs. La V1 ne couvre que l'**usage personnel**, avec des agents Claude et Codex sur les abonnements de l'utilisateur. L'usage professionnel, avec un agent Copilot, est reporté à une version ultérieure (décision de l'utilisateur).

La V1 est un harness utilisable au quotidien, **déployé chez l'utilisateur, sur Kubernetes ou avec Docker Compose** (décision de l'utilisateur : les deux conviennent), avec un nombre d'agents fixe. Elle est écrite **dans un nouveau dépôt, sans reprendre le code du POC** (décision de l'utilisateur). Le POC sert seulement de référence : pour le comportement attendu, et pour les erreurs à ne pas refaire (voir « Leçons du POC »).

Ce que le harness apporte de plus que les outils des éditeurs : un seul écran pour plusieurs fournisseurs, un hébergement sur sa propre infrastructure avec le contrôle de la sortie réseau, et un cloisonnement des agents entre eux.

Quatre idées portent la V1 :

1. **Chaque agent porte ses propres secrets** en V1, pour faire simple (décision de l'utilisateur) : identifiant de son modèle et accès GitHub sont montés dans son conteneur, et lui seul les reçoit. Le core ne détient que les siens. Le cloisonnement se fait entre agents, par l'orchestrateur (namespaces Kubernetes ou secrets par service dans Compose).
2. **L'agent travaille avec git et gh comme un développeur.** Il n'y a pas d'outils du harness pour ouvrir un dépôt ou une PR.
3. **Le moins d'état possible.** Le core garde son état dans Postgres et n'a pas de disque. Le disque d'un agent est un cache jetable : si on le perd, l'agent repart de zéro.
4. **Un seul langage, un seul contrat.** Core, agent et front sont en TypeScript et partagent les schémas zod du protocole. Le code propre à chaque SDK passe derrière une interface commune, où Copilot pourra se brancher plus tard.

## Stack

Choisie après deux remises en question (relectures indépendantes, puis comparaison de stacks complètes pour un dépôt neuf).

**La contrainte qui décide :** le SDK d'agent de Claude n'existe qu'en TypeScript et en Python. Codex a un SDK officiel en TypeScript, et `codex app-server` (JSON-RPC) n'a pas de SDK Python officiel. L'agent est donc en TypeScript. Écrire le core dans un autre langage ajouterait un deuxième langage et un contrat à dupliquer.

| Élément | Choix |
| --- | --- |
| Dépôt | **Monorepo pnpm** `shepod` : `packages/protocol`, `packages/core`, `packages/web`, `packages/agent` (paquets `@shepod/protocol`, `@shepod/core`, `@shepod/web`, `@shepod/agent`), plus `deploy/k8s/` (base Kustomize) et `deploy/compose/` (Docker Compose) |
| Environnement | **Node LTS** actuelle, qui exécute TypeScript sans outil supplémentaire |
| Contrat | **zod** dans `protocol` : messages entre core et agent, événements, API du front |
| Core | **Hono** (HTTP, SSE, cookies, en-têtes de sécurité, validation zod, limite de taille du corps). WebSocket des agents sur **`ws`** |
| Base | **Postgres**, avec **Drizzle** pour le schéma et les migrations |
| Front | **SvelteKit (Svelte 5) en mode statique** (`adapter-static`, sans rendu serveur), compilé par Vite et servi par le core. **shadcn-svelte** (Bits UI) + **Tailwind**. **Svelte AI Elements** pour les composants de chat, copiés et adaptés. **svelte-streamdown** pour le Markdown en flux. **highlight.js** pour le code, **xterm** pour le terminal |
| Agent | SDK **Claude Agent** ; pour Codex, `codex app-server` ou le **SDK Codex** selon le prototype (lot 1) |
| Outils | **Vitest** pour les tests, **Biome** pour le lint et le formatage |
| Déploiement | **Kubernetes** (Kustomize, un Deployment par agent) **ou Docker Compose** (un service par agent). Mêmes images, mêmes chemins de secrets |

**Écartés :**

| Écarté | Pourquoi |
| --- | --- |
| Elixir/Phoenix (LiveView) | Le plus adapté au temps réel, mais un deuxième langage, un contrat recopié à la main, et LiveView fait doublon avec le front Svelte |
| Go, Python, JVM pour le core | Un deuxième langage pour un gain nul en usage solo. Python n'a pas de SDK Codex officiel |
| React | Les composants de chat (AI Elements, Streamdown) existent aussi en Svelte, en portages communautaires copiés dans le dépôt. Seul avantage restant : les agents connaissent mieux React que Svelte 5 |
| htmx | Le flux d'une conversation (deltas, cartes qui se mettent à jour, Markdown) finit en assemblage de remplacements de fragments et de rendu côté client. Une application Svelte qui reçoit des événements typés est plus simple, et la CSP stricte vient sans effort |
| Bun | Les SDK d'agent visent Node : risque inutile |
| Redis, NATS, gRPC | Un seul core, un seul canal par agent. Postgres (`LISTEN/NOTIFY`) suffira si plusieurs cores arrivent un jour |
| Moteur de workflow (Temporal, Restate) | Un tour tourne dans l'agent. Survivre à un redémarrage du core relève du protocole (numéros d'événements et renvoi), pas d'un moteur |
| ACP | Perd les sous-agents, les workflows, les quotas et le contrôle des outils |

## Objectifs, non-objectifs, anti-objectifs

- **Objectifs**
  1. **Les fonctions du POC, réécrites :**
     - plusieurs conversations en parallèle, chacune liée à un agent ;
     - les profils d'agent ;
     - un worktree git par conversation, et la vue des changements ;
     - le terminal dans le conteneur de l'agent ;
     - les questions de l'agent à l'utilisateur, les pièces jointes, `show_file` ;
     - les cartes de sous-agents et de workflows ;
     - le coût et les quotas.
  2. **Postgres** pour tout l'état du core, et un core qui survit à un redémarrage sans perdre les tours en cours.
  3. **Une interface commune `AgentDriver`** pour Claude et Codex.
  4. **Supprimer une conversation**, avec tout ce qui lui appartient.
  5. **git et gh dans le conteneur**, avec le secret GitHub de l'agent monté dans son conteneur : PAT ou GitHub App, au choix du profil.
  6. **Les identifiants des modèles montés dans le conteneur de l'agent**, y compris la session ChatGPT de Codex, qui se renouvelle sur le disque de l'agent.
  7. **Le déploiement à agents fixes, sur Kubernetes ou Docker Compose,** exploitable : arrêt propre, limites de ressources, réseau cloisonné et vérifié, images tagguées, `/healthz`.
  8. **Deux façons de créer un agent :** partir de l'image d'agent fournie (`FROM`), ou installer l'agent dans sa propre image (voir point 7, « Images d'agent personnalisées »).
- **Non-objectifs (V1)**
  - L'usage pro et l'agent Copilot : reportés. L'interface `AgentDriver` est faite pour l'accueillir.
  - La relecture et la délégation entre agents : reportées.
  - Reprendre le code ou les données du POC.
  - Les notifications (Discord) et les webhooks entrants.
  - Le SSO, le multi-utilisateur et les droits.
  - Plusieurs réplicas du core.
  - Un conteneur par conversation.
  - Des agents sans disque.
  - La liste blanche par domaine pour la sortie réseau (Cilium `toFQDNs` ou proxy).
  - GitHub Enterprise Server.
  - Le proxy MCP.
  - Une application mobile. Le front doit seulement rester lisible sur un téléphone.
- **Anti-objectifs** (un échec même si ça marche)
  - Un jeton GitHub **écrit sur le disque** de l'agent, dans la config git ou dans celle de gh.
  - Un agent qui obtient un secret d'un **autre** agent, par exemple en montant un Secret d'un autre namespace ou un secret Compose déclaré pour un autre service.
  - Un secret dans une variable d'environnement du conteneur ou dans une image.
  - Une commande git qui attend indéfiniment parce que l'agent ou le core est mort.
  - Un redéploiement du core qui fait perdre les tours en cours.
  - Une conversation qui ne peut plus avancer parce que le disque de l'agent a été perdu.
  - Une suppression de conversation sans confirmation, ou qui laisse croire que rien ne sera perdu alors qu'il reste des modifications non commitées ou des commits non poussés.
  - Du texte venant d'un agent ou d'un dépôt affiché sans être nettoyé.

### Hypothèses acceptées

- Un agent peut lire à tout moment, depuis son shell, tous ses propres secrets : ils sont montés dans son conteneur. Le cloisonnement se fait **entre agents**, pas entre un agent et ses propres secrets.
- La session ChatGPT de Codex vit sur le disque jetable de l'agent. Dès que Codex l'a renouvelée une fois, la copie du Secret est probablement périmée (jeton de renouvellement remplacé, à confirmer par le scénario 4 du lot 1). **Perdre le disque oblige donc presque toujours à refaire `codex login`** et à mettre à jour le Secret.
- **Le disque d'un agent est jetable.** S'il est perdu, on perd le travail non poussé et les sessions des SDK. Les seules données durables sont dans Postgres et dans les dépôts git distants.
- Les dépôts sont sur **github.com**.
- Sur Kubernetes, l'utilisateur fournit Postgres et ses sauvegardes, ainsi que le mécanisme de secrets de son dépôt GitOps. Avec Docker Compose, Postgres est un service du fichier Compose, avec son volume ; ses sauvegardes restent à la charge de l'utilisateur.

## Approches

| | Choix | Retenu | Écarté, et pourquoi |
| --- | --- | --- | --- |
| 1 | Faire évoluer le POC ou repartir ? | **Dépôt neuf**, sans reprendre de code (décision de l'utilisateur) | **Faire évoluer le POC** par lots de retraits et de corrections |
| 2 | Langage | **Tout TypeScript** (décision de l'utilisateur) | **Elixir/Phoenix** pour le core et le front, voir « Stack » |
| 3 | Front | **Svelte 5**, application qui reçoit des événements typés | **htmx**, voir « Stack » |
| 4 | Où vivent les secrets ? | **Dans le conteneur de chaque agent** en V1 : identifiant du modèle et accès GitHub (décisions de l'utilisateur) | **Dans le core**, fournis à chaque tour ou à chaque appel de git : aucun secret au repos chez l'agent, mais il faut garder la session ChatGPT de Codex dans Postgres, l'échanger à chaque tour et récupérer ses renouvellements, plus une demande au core par commande git. À reconsidérer après la V1 |
| 5 | Comment l'agent accède-t-il à GitHub ? | **git et gh directement**, avec le secret GitHub de l'agent (décision de l'utilisateur) | **Des outils du harness** (`open_repo`, `create_pull_request`) : à maintenir pour chaque SDK, et plus pauvres que gh |
| 6 | Comment git et gh obtiennent-ils le jeton ? | **Lu à chaque appel** : le PAT relu dans son fichier, le jeton d'App gardé en mémoire par le processus de l'agent jusqu'à 5 minutes avant son expiration. Un PAT changé s'applique sans redémarrer le pod | **`gh auth login` ou le jeton dans la config git** : le jeton finit écrit sur le disque de l'agent |
| 7 | Où vit l'état ? | **Postgres pour le core, un PVC jetable pour chaque agent** (décision de l'utilisateur) | **SQLite sur un PVC** : le core reste avec état. **Des agents sans disque** : il faudrait pousser le travail en cours et sauvegarder les sessions des SDK à chaque tour |
| 8 | Forme d'`AgentDriver` | **Par session et dans les deux sens** : ouvrir ou reprendre, envoyer, recevoir les demandes du SDK, annuler, supprimer | **Un `runTurn()` qui renvoie un résultat**, calqué sur `codex exec` : il ne convient ni à `app-server` ni à Copilot |
| 9 | Supprimer une conversation ? | **Tout supprimer** : l'historique dans le core, les dossiers et les branches chez l'agent (décision de l'utilisateur) | **Archiver**, c'est-à-dire garder l'historique lisible et supprimer seulement les dossiers |
| 10 | Un dépôt ou plusieurs ? | **Un monorepo** : un changement de contrat se fait en un commit, le core et l'agent sont construits à partir du même commit (les deux images portent le même SHA), une seule CI | **Un dépôt par composant** : il faudrait publier `protocol` comme paquet versionné et suivre quelles versions du core et de l'agent sont compatibles |

## Design

### 1. Le contrat (`protocol`)

- **Un seul paquet de schémas zod**, importé par le core, l'agent et le front. Les types TypeScript en sont dérivés, jamais écrits à part.
- **Trois familles de messages :**
  - **entre core et agent**, sur le WebSocket : tours, événements de l'agent, demandes et réponses (vue des changements, suppression, terminal) ;
  - **les événements d'une conversation** (`ConversationEvent`) : ce que le core enregistre et ce que le front affiche ;
  - **l'API du front** : corps des requêtes et des réponses JSON.
- **Chaque schéma a ses bornes :** `.max()` sur les chaînes et les contenus de fichiers, tailles de tableaux limitées.
- **Version du contrat.** Pendant un déploiement, le core et un agent peuvent tourner un moment dans des versions différentes. L'agent annonce la version du contrat à l'ouverture du WebSocket ; le core refuse une version incompatible avec un message clair, et l'agent apparaît « incompatible » dans le front au lieu d'échanger des messages mal compris.

### 2. Le core

**Organisation.**

- Un module de domaine « conversations et tours », pur et testable sans réseau.
- Des transports à part : HTTP et SSE (Hono), WebSocket des agents, terminal.
- Deux ports : **8080** pour le front, **8081** pour les agents. Le port des agents n'accepte que le WebSocket.

**Postgres.**

- L'URL de connexion est lue dans le secret `/run/secrets/database_url`. Où tourne Postgres (CloudNativePG, un Postgres existant…) ne concerne pas le harness.
- Tables, au minimum : `conversations`, `events`, `files`, `turns` (en cours et en attente), `pending_deletions`. Schéma et migrations par Drizzle.
- Les deltas de texte d'un tour sont regroupés avant écriture.

**Survivre à un redémarrage.**

- Les tours en cours et la file d'attente sont dans `turns`. Au redémarrage, le core les recharge. Quand un agent se reconnecte, il renvoie les événements que le core n'a pas acquittés, et les tours reprennent au lieu d'être annulés.
- **Une question de l'agent en attente de réponse** est enregistrée dans Postgres. Après un redémarrage du core, le front la réaffiche, et la réponse de l'utilisateur part vers l'agent à sa reconnexion. Côté agent, la question reste en attente tant que la connexion est coupée, sans délai qui la fasse échouer.
- Le core intercepte SIGTERM : il cesse d'accepter des tours, ferme les flux SSE proprement (le front se reconnecte seul) et attend la fin des écritures.
- Un **agent** qui redémarre perd ses tours en cours. Le core les marque en erreur avec un message clair (« l'agent a redémarré, tour perdu »).

**Le WebSocket entre core et agent.**

- L'agent ouvre la connexion vers le core avec son jeton core. Aucun port entrant chez l'agent.
- Un heartbeat ping/pong des deux côtés. Une connexion qui ne répond plus est fermée, et l'agent est marqué hors ligne.
- Chaque événement envoyé par l'agent porte un **numéro de séquence** par tour. Le core acquitte ; l'agent garde en mémoire ce qui n'est pas acquitté et le renvoie à la reconnexion.
- Une couche **demande → réponse** typée sert toutes les demandes entre core et agent. Chaque demande a un identifiant, un délai maximal et une erreur explicite en cas de délai dépassé.
- Le core répond toujours pour l'agent lié au jeton core de la connexion, jamais pour un nom lu dans le message.
- `maxPayload` sur le serveur WebSocket, en plus des bornes des schémas.
- **Le terminal ne doit pas ralentir les conversations.** Une grosse sortie (un `cat` d'un log, par exemple) partagerait sinon la connexion avec les événements des tours. Deux options, au choix du builder : un **WebSocket dédié au terminal** (même port 8081, même jeton core), ou un **contrôle de flux** sur le canal du terminal (fenêtre d'octets non acquittés, pause de la PTY quand elle est pleine). Dans les deux cas, les événements des tours restent prioritaires.
- `wss://` dès qu'un agent tourne hors du réseau privé du core.

**Profils.**

- Un dossier par agent : `profiles/<agent>/` avec `profile.yaml`, `SOUL.md` (identité, en tête des instructions), `skills/` et `agents/` (format des plugins Claude Code).
- `profile.yaml` : `description`, `sdk` (`claude` ou `codex`), `model`, `effort`, `permissions` (`all` ou `read-only`), `maxTurns`, `github` (voir point 5).
- Le core relit et valide les profils à chaque tour, et envoie à chaque agent son propre profil avec le tour. Les liens symboliques ne sont jamais suivis, et la taille totale est bornée.

### 3. Le front (`web`)

- **Une application SvelteKit en mode statique,** servie par le core sur la même origine que l'API : pas de CORS, cookie `SameSite=Strict` sans configuration. Le core ne produit pas de HTML.
- **En développement,** le serveur de Vite tourne à part, avec rechargement à chaud, et redirige `/api` vers le core local.
- **Connexion :** un jeton du front, échangé contre un cookie `HttpOnly`, `Secure`, `SameSite=Strict`. Le core vérifie l'en-tête `Origin` sur toute requête qui modifie quelque chose.
- **Un flux SSE par conversation ouverte,** avec `Last-Event-ID` : ouvrir une conversation, c'est charger ses événements puis suivre le flux à partir du dernier. **Un flux SSE global** pour la liste des agents (en ligne ou non) et des conversations. Aucune interrogation périodique.
- **Rendu :** le Markdown est rendu au fil de l'eau par svelte-streamdown, qui gère un bloc de code encore ouvert, et nettoyé (aucun HTML brut venant d'un agent ou d'un dépôt n'est exécuté) ; les liens s'ouvrent dans un nouvel onglet avec `noopener`. Code coloré par highlight.js, avec un bouton de copie. *svelte-streamdown est un portage communautaire : vérifier son activité avant de s'engager ; repli : marked + DOMPurify.*
- **CSP stricte :** pas de `unsafe-eval`, pas de `unsafe-inline` pour les scripts.
- **Composants :** shadcn-svelte pour la structure (barre latérale, boîtes de dialogue, menus, onglets, notifications). Pour la conversation, les composants de Svelte AI Elements (conversation, messages, zone de saisie) sont copiés dans le dépôt et adaptés à nos événements, sans reprendre leur format de messages. Les cartes d'outils, de sous-agents et de workflows, les questions et les fichiers sont faits maison.
- **Écrans :** la liste des conversations et des agents, une conversation, la vue des changements, le terminal. Lisible sur un téléphone.

### 4. L'agent et `AgentDriver`

**Prototype d'abord : `codex app-server` (lot 1).**

- **Avant de figer `AgentDriver`,** un prototype jetable du driver Codex sur `codex app-server` (JSON-RPC, dans le même binaire que Codex). Ce mode apporte :
  - un seul processus par agent ;
  - des questions natives (`item/tool/requestUserInput`) ;
  - les quotas (`account/rateLimits/updated`) ;
  - la suppression de thread (`thread/delete`) ;
  - un `cwd` et des instructions propres à chaque thread.
- **Le prototype doit vérifier :**
  - qu'un tour complet passe, avec une question et une reprise ;
  - que les quotas remontent ;
  - que `requestUserInput` se déclenche bien avec `approvalPolicy: never` ;
  - que `app-server` renouvelle lui-même la session ChatGPT dans son `CODEX_HOME`, sur le disque de l'agent.
- **S'il réussit,** le driver Codex utilise `app-server`. **S'il échoue,** il utilise le SDK Codex (voir point 5 pour la session).
- **Le risque connu :** `app-server` est marqué `[experimental]` dans le CLI.

**L'interface.**

- **Emplacement :** `agent/src/drivers/claude.ts` et `codex.ts`. Le code commun d'un tour reste hors des drivers : profil, worktree, pièces jointes, outils du harness.
- **Contrat :**
  - ouvrir ou reprendre une session, ce qui renvoie une poignée ;
  - envoyer un message, ce qui renvoie un flux d'événements ;
  - recevoir les demandes du SDK (question, identifiants, outil) ;
  - annuler ;
  - supprimer la session.
- **Identifiants :** le driver lit le secret monté et le remet au SDK : le jeton Claude relu à chaque tour et passé dans l'`env` du SDK, la session Codex dans son `CODEX_HOME` (point 5). Les commandes lancées par l'agent ne reçoivent pas ces variables, dans la mesure où le SDK le permet.
  - *Nuance avec les anti-objectifs :* l'`env` passé au SDK n'est pas l'environnement du conteneur, et le jeton n'est écrit nulle part. Si le SDK transmet malgré tout cette variable aux commandes qu'il lance (outil Bash de Claude Code), c'est couvert par l'hypothèse acceptée : l'agent peut de toute façon lire ses propres secrets. À vérifier au lot 2 et à noter, sans bloquer.
- **Capacités déclarées,** par exemple questions natives, sous-agents, quotas, lecture seule.
  - Une capacité **de sécurité** manquante empêche le tour : lecture seule.
  - Une capacité **d'affichage** manquante fait seulement disparaître la carte correspondante.
- **Session perdue :** si la reprise échoue parce que la session du SDK n'existe plus (disque perdu), le driver ouvre une nouvelle session. La conversation affiche « contexte perdu : l'agent repart de zéro ».
- **Tests :** une suite de conformité commune aux drivers, qui rejoue des **échanges réels enregistrés** avec chaque SDK, et non des SDK simulés à la main.

**Outils du harness.** `show_file` (montrer un fichier dans la conversation), et `ask_user` pour un SDK sans question native. Ils sont servis par un serveur MCP dans le processus pour Claude, et sur `127.0.0.1` pour Codex.

**Worktrees.**

- Un clone partagé par dépôt dans `~/repos`, un worktree par conversation dans `~/sessions/<id>`, sur la branche `agent/<id>`.
- Un worktree absent est recréé à partir de `agent/<id>` si la branche existe sur le dépôt distant, sinon à partir de la branche par défaut.
- **La vue des changements :** le core la demande à l'agent, qui renvoie le diff du worktree par rapport à sa base.

**Instructions des dépôts : suivies par tous les agents** (décision de l'utilisateur). L'agent lit de toute façon tout le dépôt, donc ignorer ces fichiers ne le protégerait pas d'une instruction piégée.

- Claude charge le `CLAUDE.md` du dépôt avec `settingSources: ["project"]`. Ce réglage charge aussi `.claude/settings.json`, donc les hooks du dépôt. C'est accepté, puisque l'agent exécute déjà le code du dépôt.
- Codex lit `AGENTS.md`.
- Le `SOUL.md` et les skills du profil s'ajoutent à ces instructions.

**Consignes données à l'agent :** utiliser git et gh, ne jamais pousser sur la branche par défaut, cloner un autre dépôt dans le dossier de la conversation.

### 5. Les secrets

**Où ils sont.**

| Fichier | Monté dans | Pour |
| --- | --- | --- |
| `database_url` | le core | connexion à Postgres |
| `core_tokens/<agent>` | le core | vérifier le jeton de chaque agent |
| `front_token` | le core | connexion au front |
| `core_token` | l'agent | connexion au core |
| `claude_oauth_token` | l'agent | profil `sdk: claude` (jeton de `claude setup-token`) |
| `codex_auth.json` | l'agent | profil `sdk: codex` (session ChatGPT de `codex login`), **import seulement** |
| `github_pat` | l'agent | profil `github.auth: pat` |
| `github_app_key` | l'agent | profil `github.auth: app` |

- Tous sont montés sous `/run/secrets/` : par un volume projeté sur Kubernetes, par la clé `secrets:` de Compose, qui les place aussi sous `/run/secrets/<nom>`. Ce sont des fichiers, jamais des variables d'environnement.
- Les secrets d'un agent ne sont donnés qu'à lui : dans son namespace sur Kubernetes, déclarés pour son seul service dans Compose.
- Le core ne voit jamais les identifiants des modèles ni les accès GitHub.
- **Secret manquant :** l'agent vérifie au démarrage, et au début de chaque tour, que les secrets demandés par son profil sont là. S'il en manque un, le tour échoue avec un message qui nomme le fichier.

**Jeton Claude.** Relu à chaque tour : un jeton changé dans le secret s'applique au tour suivant, sans redémarrer le conteneur (sur Kubernetes ; avec Compose, un secret changé demande de recréer le conteneur).

**La session ChatGPT de Codex.**

- Codex renouvelle sa session en réécrivant `auth.json`. Le Secret étant en lecture seule, l'agent **importe** `codex_auth.json` dans le `CODEX_HOME` de l'agent, sur son disque : au premier démarrage, et chaque fois que le contenu du Secret change (nouveau `codex login`), détecté au hash de son contenu. Codex renouvelle ensuite la session sur place.
- **Avec `app-server`,** un seul processus utilise ce `CODEX_HOME` : un seul renouvellement à la fois.
- **Avec le SDK Codex,** toutes les conversations de l'agent partagent ce `auth.json`. Limite acceptée : deux renouvellements simultanés peuvent invalider la session ; il faut alors refaire `codex login`.
- **Session expirée ou invalide :** le tour échoue avec un message qui dit de refaire `codex login` et de mettre à jour le Secret.
- **Après la perte du disque,** l'agent réimporte le Secret, mais sa session a probablement été remplacée depuis par un renouvellement. Le premier tour échoue alors avec le message ci-dessus. Le front l'annonce dès la reconnexion de l'agent si le driver peut le détecter (par exemple `account/read` au démarrage).

**Jeton GitHub.**

- **Profil :** `github: { auth: "pat" }` ou `github: { auth: "app", appId, installationId }`.
- **Dans l'agent,** une seule fonction `getGitHubToken()`, selon le profil :
  - en `pat`, elle relit `/run/secrets/github_pat` à chaque appel : un PAT changé dans le secret s'applique sans redémarrer le conteneur, sur Kubernetes ;
  - en `app`, elle crée un jeton d'installation avec `/run/secrets/github_app_key`, valable pour tous les dépôts de l'installation, et le garde **en mémoire** jusqu'à 5 minutes avant son expiration.
- **Elle sert à deux choses :**
  - un credential helper git, configuré pour `https://github.com` seulement, qui ne stocke rien ;
  - une enveloppe autour de `gh`, qui définit `GH_TOKEN` pour la seule commande lancée.

  Ils marchent pour les commandes de l'agent comme pour le terminal. Le jeton n'est jamais écrit dans la config git ni dans celle de gh (pas de `gh auth login`).
- **Identité des commits :**
  - en `app`, le bot de l'App : `<slug>[bot]` et son adresse noreply ;
  - en `pat`, le propriétaire du PAT, lu par l'agent via `GET /user`, avec son adresse noreply.
- **Dépôts privés :** le dépôt d'une conversation peut être privé, puisque le premier `fetch` passe par le credential helper.

### 6. Supprimer une conversation, et le disque perdu

**La suppression.**

- **Front.** Une action « Supprimer » sur une conversation. Le core demande d'abord à l'agent ce qui serait perdu :
  - les fichiers modifiés ou non suivis ;
  - les commits qui ne sont sur aucune branche distante (`--not --remotes`).

  Le contrôle couvre tous les dépôts git du dossier de la conversation, y compris ceux que l'agent a clonés lui-même, et toutes les branches créées dans son worktree. La boîte de confirmation liste ces éléments, ou dit qu'il n'y a rien.
- **Core.**
  - Il arrête le tour en cours s'il y en a un.
  - Il supprime la conversation, ses événements, ses fichiers et ses tours.
  - Il enregistre la suppression dans `pending_deletions` et l'envoie à l'agent.
- **Agent.** Il supprime :
  - le dossier `~/sessions/<id>` et les dossiers `<id>--*` ;
  - la branche `agent/<id>` et les autres branches créées dans le worktree ;
  - le dossier de Codex de la conversation s'il existe ;
  - la session du SDK, par le driver.

  Le clone partagé reste.
- **Agent hors ligne ou sans réponse :** on peut supprimer quand même, et la confirmation dit « Impossible de vérifier ce qui serait perdu : l'agent ne répond pas ». La suppression part à la reconnexion de l'agent.
- **« Tout vider »** suit la même règle.

**Le disque perdu.** Worktree recréé et session du SDK remplacée, comme décrit au point 4.

### 7. Déploiement et exploitation

Deux cibles, au choix de l'utilisateur : **Kubernetes** et **Docker Compose**. Elles utilisent les mêmes images, les mêmes chemins de secrets (`/run/secrets/…`), le même disque d'agent (`/home/node`) et les mêmes ports.

**Commun aux deux.**

- **Deux images :** le core (avec le front compilé, sans les SDK) et l'agent (avec les SDK, git, `gh` et `node-pty`).
- **Multi-arch** (amd64, arm64). Les dépendances natives sont installées sur l'architecture cible.
- L'agent tourne avec l'utilisateur `node` (uid 1000), `HOME=/home/node`.
- **Tags par SHA,** jamais `:latest`. Renovate met à jour les dépendances et les images de base.
- `/healthz` sur le core ; logs en JSON sur stdout ; arrêt propre sur SIGTERM.
- **Accès au front :** par VPN de préférence, en gardant le jeton du front comme second facteur. Le front ouvre un shell root dans chaque agent : c'est le point le plus sensible.
- **Disque des agents :** pas de sauvegarde, puisqu'il est jetable, mais une alerte sur son taux d'occupation.
- **Surveillance :** une alerte « agent hors ligne » et une alerte sur l'occupation des disques. Prometheus n'est pas nécessaire.

**Images d'agent personnalisées.** L'image d'agent fournie est une base, pas une obligation. L'utilisateur crée un agent de deux façons :

| | 1. Partir de l'image fournie | 2. Installer l'agent dans sa propre image |
| --- | --- | --- |
| Comment | `FROM ghcr.io/<owner>/shepod-agent:<sha>`, puis ses outils (JDK, Go, bases de données de test…) | une image quelconque, dans laquelle on installe l'agent (paquet `@shepod/agent`, version fixée) |
| Ce qui est déjà là | Node, l'agent, les SDK, git, `gh`, `node-pty`, l'utilisateur `node` | rien : c'est à l'image de fournir les prérequis ci-dessous |
| Mise à jour | Renovate suit le tag de l'image de base | Renovate suit la version du paquet |
| Pour | le cas courant | une image existante qu'on ne veut pas reconstruire (image d'équipe, distribution imposée) |

- **Prérequis d'une image, quel que soit le mode :** Node LTS, git, `gh`, un shell. Le binaire Codex est apporté par le paquet de l'agent. `node-pty` est facultatif : sans lui, l'agent n'annonce pas la capacité « terminal », et le front masque le terminal.
- **Utilisateur et disque :** l'agent travaille dans `$HOME`, où est monté son disque. L'image fournie utilise `node` (uid 1000) et `/home/node`. Une image personnalisée qui en diffère doit adapter le montage et `fsGroup` dans ses manifests ou son fichier Compose. L'agent refuse de démarrer si `$HOME` n'est pas inscriptible.
- **Le paquet `@shepod/agent`** est construit à partir du monorepo, avec `protocol` inclus dedans : rien d'autre à publier. Il est publié en même temps que l'image, avec la même version, sur GitHub Packages. Il fournit la commande `shepod-agent` (démarrage) et `shepod-agent doctor` (vérification de l'image).
- **Vérification au démarrage :** l'agent contrôle les prérequis (versions de Node, git, `gh`, présence de `node-pty`) en plus des secrets. Il annonce le résultat au core en ouvrant le WebSocket, et le front l'affiche pour chaque agent (par exemple « `gh` manquant »). Un prérequis **de sécurité** manquant (git sans le credential helper, par exemple) empêche les tours ; un prérequis **d'affichage** ne fait que retirer la fonction.
- **Version du contrat :** une image personnalisée peut rester longtemps sur une vieille version de l'agent. Le refus d'une version incompatible (point 1) s'applique tel quel, avec dans le message la version attendue et celle de l'agent.
- **Ce que le harness ne contrôle pas :** le contenu d'une image personnalisée. Les anti-objectifs restent la responsabilité de l'utilisateur : pas de secret dans l'image ni dans ses variables d'environnement. La doc de l'image fournie le rappelle.

#### Kubernetes

Manifests dans `deploy/k8s/` (base Kustomize, images fixées par les `images:` de Kustomize).

**Core** (namespace en Pod Security `restricted`).

- Un Deployment à une réplique, stratégie `Recreate`, **sans PVC**.
- `readOnlyRootFilesystem`.
- `terminationGracePeriodSeconds` assez long pour l'arrêt propre.
- Une PriorityClass plus haute que celle des agents.
- Des requests et des limits.
- Secrets montés par un volume projeté (pas de `subPath`), pour que kubelet les mette à jour sur place : `database_url`, les jetons core des agents, le jeton du front.
- `/healthz` en readiness et en liveness.
- Logs en JSON sur stdout.

**Agents** (un namespace par agent, Pod Security `baseline`).

- Un Deployment à une réplique, stratégie `Recreate`.
- Un PVC **jetable** monté sur `/home/node`, avec `fsGroup: 1000`.
- Ses Secrets, montés par un volume projeté (pas de `subPath`) : `core_token`, l'identifiant de son modèle (`claude_oauth_token` ou `codex_auth.json`) et son accès GitHub (`github_pat` ou `github_app_key`).
- `automountServiceAccountToken: false`.
- `seccompProfile: RuntimeDefault`.
- Des requests et des limits, mémoire et `ephemeral-storage` compris.
- Des nœuds séparés de ceux du core, par taint ou affinité. L'agent est root grâce à `sudo` : une évasion du conteneur ne doit pas atterrir sur le nœud du core, ni lire les secrets des autres agents qui tourneraient sur le même nœud. *(Mon choix : on garde `sudo` en V1 avec ces protections, et on le retirera plus tard en mettant les outils dans l'image.)*

**Profils.** Une ConfigMap générée par Kustomize, avec `disableNameSuffixHash: true` et sans `subPath`. Modifier un profil ne redémarre aucun pod, puisque le core relit les profils à chaque tour.

**NetworkPolicies.**

- **Agents :** ils peuvent sortir vers le DNS, le port 8081 du core et Internet, sauf les plages privées, le CIDR du cluster et `169.254.169.254`. Aussi en IPv6 si le cluster est en double pile. Ils n'acceptent aucune connexion entrante.
- **Core :** le port 8081 est ouvert aux seuls namespaces des agents, et le port 8080 au seul accès au front. Il peut sortir vers le DNS et Postgres. Il n'a pas besoin d'Internet : ni GitHub, ni les fournisseurs de modèles.
- **Vérification avant chaque déploiement,** depuis un pod agent : `core:8080`, `169.254.169.254`, un autre namespace, le kubelet et Postgres doivent être injoignables, tandis que `core:8081` et Internet doivent répondre.

**Secrets.** Ils passent par le mécanisme déjà en place dans le dépôt GitOps de l'utilisateur (ExternalSecret ou SOPS).

**Disque des agents.** Le PVC peut être agrandi (`allowVolumeExpansion`).

#### Docker Compose

Fichier dans `deploy/compose/compose.yaml`, sur une machine de l'utilisateur. Le même fichier sert au développement local, avec un `compose.override.yaml` qui construit les images depuis les sources.

- **Services :** `postgres` (avec un volume nommé), `core`, et un service par agent (`agent-<nom>`), chacun avec `restart: unless-stopped`.
- **Secrets :** déclarés en fichiers (`secrets:` de Compose, fichiers locaux ignorés par git) ; chaque service ne reçoit **que** les siens. Changer un secret demande de recréer le conteneur concerné.
- **Disque des agents :** un volume nommé par agent, monté sur `/home/node`. Le supprimer revient à perdre le disque, ce qui est accepté.
- **Core :** `read_only: true` avec un `tmpfs` sur `/tmp`, `stop_grace_period` assez long pour l'arrêt propre, `healthcheck` sur `/healthz`, limites de mémoire et de CPU. Profils montés en lecture seule depuis un dossier de la machine.
- **Agents :** limites de mémoire et de CPU. L'agent garde `sudo` (même choix que sur Kubernetes), donc pas de `no-new-privileges` pour lui.
- **Réseaux :**
  - `db` : `postgres` et `core` seulement ;
  - `agents` : `core` et les agents, pour le port 8081 ;
  - les agents sortent vers Internet par le réseau par défaut ; le core n'en a pas besoin ;
  - le port 8080 du core est publié sur l'adresse du VPN ou sur `127.0.0.1`, jamais sur toutes les interfaces ;
  - Postgres et le port 8081 ne sont pas publiés.
- **Ce qu'on perd par rapport à Kubernetes :** pas de NetworkPolicies, donc les agents peuvent joindre le réseau local de la machine et `169.254.169.254` ; pas de nœuds séparés, donc une évasion d'un conteneur d'agent atteint la machine qui porte aussi le core et les secrets des autres agents. *Mon choix : accepté pour la V1 ; des règles `DOCKER-USER` pour bloquer les plages privées depuis le réseau des agents sont décrites dans le README, en option.*
- **Vérification avant chaque déploiement,** depuis un conteneur d'agent : Postgres et `core:8080` injoignables, `core:8081` et Internet joignables.

## Leçons du POC

Ce que le POC faisait et que la V1 ne doit pas refaire :

- Le jeton GitHub écrit dans la config git du worktree.
- Un WebSocket sans `maxPayload`, et une taille de fichier vérifiée seulement après la mise en mémoire.
- Une CSP avec `unsafe-eval`, imposée par des attributs htmx évalués.
- Un cookie de session sans `Secure`, et un corps de requête lu sans limite.
- Les tours en cours annulés quand le core redémarre.
- Les instructions du dépôt ignorées par Claude (`settingSources: []`).
- Une liste des agents et des conversations rafraîchie en interrogeant le serveur toutes les 3 secondes.
- Un serveur HTTP écrit à la main (routage par expressions régulières) dans un seul fichier de près de 900 lignes.

## Ordre des lots

Chaque lot livre un harness qui fonctionne de bout en bout.

1. **Prototype `codex app-server`,** jetable, hors des paquets du dépôt. Il tranche le driver Codex et la forme d'`AgentDriver`.
2. **Socle de bout en bout avec Claude,** en deux temps :
   - **2a. Le chemin le plus court :** monorepo, `protocol`, core (Hono, Postgres, WebSocket simple), agent (`AgentDriver` et driver Claude avec le jeton monté, profils, worktree), front (connexion, liste, conversation en flux). Le fichier Docker Compose de `deploy/compose/` pour lancer le tout en local.
   - **2b. La robustesse :** heartbeat, demandes → réponses, séquences et renvoi, arrêt propre, reprise des tours après un redémarrage du core, questions de l'agent (y compris en attente pendant un redémarrage).
3. **Driver Codex,** selon le prototype, avec l'import de la session ChatGPT sur le disque de l'agent.
4. **GitHub :** secret dans le conteneur de l'agent (PAT ou App), credential helper, enveloppe `gh`, identité des commits, dépôts privés.
5. **Le reste des fonctions,** en deux temps :
   - **5a. Le travail de l'agent :** vue des changements, terminal (avec son canal séparé ou son contrôle de flux), pièces jointes, `show_file`.
   - **5b. Le suivi :** cartes de sous-agents et de workflows, coût et quotas.
6. **Suppression d'une conversation,** et reprise après la perte du disque.
7. **Déploiement et exploitation :** Kubernetes et Docker Compose, publication de l'image d'agent et du paquet `@shepod/agent`, `shepod-agent doctor`, et un exemple de chaque mode de création d'un agent (une image `FROM` l'image fournie, une image Debian où l'on installe le paquet).

## Laissé au builder

- L'emplacement du nouveau dépôt (son nom est `shepod`).
- Le transport entre le credential helper, l'enveloppe `gh` et le processus de l'agent : HTTP sur `127.0.0.1` ou socket Unix.
- Le regroupement des deltas de texte avant écriture.
- La liste exacte des capacités d'`AgentDriver` et leur nom.
- Les tailles maximales exactes : `maxPayload`, contenus de fichiers, corps des requêtes.
- Le rendu des écrans, dans les limites du point 3.
- Les tests du front : tests de composants avec Vitest, et un parcours de bout en bout avec Playwright. *(Mon choix.)*
- Les valeurs des requests et des limits.
- L'emplacement des fichiers de déploiement. *Mon choix :* `deploy/k8s/` (base Kustomize, référencée par le dépôt GitOps de l'utilisateur) et `deploy/compose/` dans le nouveau dépôt.
