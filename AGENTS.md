# Consignes pour les agents

Shepod est un harness d'agents de code pour une seule personne. Avant tout travail, lire :

- la spec : `docs/specs/2026-12-18-perimetre-v1-design.md` (elle fait foi en cas de désaccord) ;
- le plan du lot en cours, dans `docs/plans/`.

## Langue

- Documents, messages d'erreur, rapports et messages de commit en **français**.
- Commits petits, au format `type: message` (`feat`, `fix`, `docs`, `chore`, `test`…).

## TypeScript

- Exécuté directement par Node (24 ou plus récent), sans outil de compilation.
- Imports avec l'extension `.ts`, `import type` pour les types.
- Pas d'`enum`, pas de `namespace`, pas de propriétés de paramètres de constructeur.
- Les types du protocole sont dérivés des schémas zod de `packages/protocol`, jamais écrits à part.

## Secrets

- Ne jamais afficher ni commiter un `auth.json`, un jeton ou un fichier de `/run/secrets/`. Ne les copier que lorsque le plan le demande, et seulement dans un dossier `.codex-home*` ignoré par git.
- Toute transcription ou tout résultat commité passe par la fonction de masquage du lot.
- Avant un commit, `git status --short` ne doit rien lister sous `.codex-home*` ni sous `work/`.

## Ce que l'agent ne fait pas seul

- La connexion à ChatGPT ou à Claude (`codex login`, `claude setup-token`) : il s'arrête et la demande à l'utilisateur.
- Réécrire l'historique git ou pousser sur `main`.
