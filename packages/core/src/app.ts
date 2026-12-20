import { serveStatic } from "@hono/node-server/serve-static";
import {
  type AgentList,
  CorePath,
  type Live,
  LiveStatus,
  type Ready,
  ReadyStatus,
} from "@jbwittner/shepod-front-api";
import { Hono } from "hono";
import { HttpStatus } from "./http-status.ts";
import type { AgentRegistry } from "./registry.ts";

/** Hono pattern that matches every path. */
const ALL_PATHS = "/*";

/** Entry file of the built front end, served for any route the client-side router handles. */
const INDEX_FILE = "index.html";

/** What the core's HTTP application needs from the rest of the core. */
export type AppDeps = {
  registry: Pick<AgentRegistry, "list">;
  /** True once SIGTERM is received: /readyz then answers 503. */
  isShuttingDown: () => boolean;
  /** Whether Postgres answers a simple query; /readyz answers 503 when it does not. */
  isDatabaseReady: () => Promise<boolean>;
  /** Folder of the built front end; when absent, only the API is served. */
  staticDir?: string | undefined;
};

/** The core's HTTP application on the front-end port, without the server: tested with request(). */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.get(CorePath.livez, (c) => c.json({ status: LiveStatus.ok } satisfies Live));

  app.get(CorePath.readyz, async (c) => {
    let response: Response;
    const isShuttingDown = deps.isShuttingDown();
    // The database is not queried during shutdown: the answer is 503 either way.
    let isDatabaseReady = false;
    if (!isShuttingDown) {
      isDatabaseReady = await deps.isDatabaseReady();
    }
    // During shutdown, Kubernetes and Compose must stop sending traffic before the process exits.
    if (isShuttingDown) {
      const body: Ready = { status: ReadyStatus.shuttingDown };
      response = c.json(body, HttpStatus.serviceUnavailable);
    } else if (!isDatabaseReady) {
      const body: Ready = { status: ReadyStatus.databaseUnavailable };
      response = c.json(body, HttpStatus.serviceUnavailable);
    } else {
      const body: Ready = { status: ReadyStatus.ready };
      response = c.json(body);
    }
    return response;
  });

  app.get(CorePath.agents, (c) => c.json({ agents: deps.registry.list() } satisfies AgentList));

  // Registered before the front end, so that an unknown API route never gets index.html.
  app.all(`${CorePath.apiPrefix}${ALL_PATHS}`, (c) =>
    c.json({ error: "not found" }, HttpStatus.notFound),
  );

  if (deps.staticDir !== undefined) {
    // Static front end (SPA): an existing file, otherwise index.html for the client-side router.
    app.use(ALL_PATHS, serveStatic({ root: deps.staticDir }));
    app.get(ALL_PATHS, serveStatic({ root: deps.staticDir, path: INDEX_FILE }));
  }

  return app;
}
