import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { describe, expect, it } from "vitest";

import { AgentSocketService } from "../../src/agents/agent-socket.service.ts";
import { CoreModule, listenForFront } from "../../src/core.module.ts";
import { closedPort, coreOptions, isPortOpen, stopApplicationAfterTest } from "../helpers.ts";

/** Two addresses of this machine, as those of a container on two networks. */
const FRONT_ADDRESS = "127.0.0.1";
const AGENTS_ADDRESS = "::1";

describe("listenForFront", () => {
  it("opens the front API and the agents' WebSocket each on its own address only", async () => {
    const httpPort = await closedPort();
    const addresses = { httpAddress: FRONT_ADDRESS, agentAddress: AGENTS_ADDRESS };
    const options = coreOptions({ ...addresses, httpPort });
    const app = await NestFactory.create<NestExpressApplication>(CoreModule.register(options), {
      logger: false,
    });
    stopApplicationAfterTest(app);

    await listenForFront(app, options.config);

    const agentPort = app.get(AgentSocketService).port;
    expect((await fetch(`http://${FRONT_ADDRESS}:${httpPort}/livez`)).status).toBe(200);
    expect(await isPortOpen(AGENTS_ADDRESS, httpPort)).toBe(false);
    expect(await isPortOpen(AGENTS_ADDRESS, agentPort)).toBe(true);
    expect(await isPortOpen(FRONT_ADDRESS, agentPort)).toBe(false);
  });

  it("opens the front API on every address when none is given", async () => {
    const httpPort = await closedPort();
    const options = coreOptions({ httpPort });
    const app = await NestFactory.create<NestExpressApplication>(CoreModule.register(options), {
      logger: false,
    });
    stopApplicationAfterTest(app);

    await listenForFront(app, options.config);

    expect(await isPortOpen(FRONT_ADDRESS, httpPort)).toBe(true);
    expect(await isPortOpen(AGENTS_ADDRESS, httpPort)).toBe(true);
  });
});
