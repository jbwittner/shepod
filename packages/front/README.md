# @jbwittner/shepod-front

Shepod front end: a fully static SvelteKit application (`adapter-static`, no server rendering), served by the core.

- `pnpm dev`: Vite server with hot reload; `/api` is proxied to the local core (port 8080).
- `pnpm build`: produces `build/`, which the core image embeds.
- `pnpm typecheck`: `svelte-check`.
