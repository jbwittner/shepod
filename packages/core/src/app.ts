import { serveStatic } from "@hono/node-server/serve-static";
import type { AgentList, Live, Ready } from "@shepod/front-api";
import { Hono } from "hono";
import type { AgentRegistry } from "./registry.ts";

export type AppDeps = {
  registry: Pick<AgentRegistry, "list">;
  /** True once SIGTERM is received: /readyz then answers 503. */
  isShuttingDown: () => boolean;
  /** Folder of the built front end; when absent, only the API is served. */
  staticDir?: string | undefined;
};

/** The core's HTTP application (front end port), without the server: testable with app.request(). */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.get("/livez", (c) => c.json({ status: "ok" } satisfies Live));
  app.get("/readyz", (c) =>
    deps.isShuttingDown()
      ? c.json({ status: "shutting_down" } satisfies Ready, 503)
      : c.json({ status: "ready" } satisfies Ready),
  );

  app.get("/api/agents", (c) => c.json({ agents: deps.registry.list() } satisfies AgentList));
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  if (deps.staticDir) {
    // Static front end (SPA): an existing file, otherwise index.html for the client-side router.
    app.use("/*", serveStatic({ root: deps.staticDir }));
    app.get("/*", serveStatic({ root: deps.staticDir, path: "index.html" }));
  }

  return app;
}
