import { CloseCode, PROTOCOL_VERSION, WelcomeSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HEARTBEAT_INTERVAL_MS } from "../../../src/agents/agent-socket.ts";
import {
  connectAgent,
  exchange,
  helloOf,
  nextPingOrClose,
  roundTrip,
  type RunningAgentServer,
  startAgentServer,
} from "../../helpers.ts";

let running: RunningAgentServer | undefined;

afterEach(async () => {
  await running?.agents.close();
  running = undefined;
  vi.useRealTimers();
});

describe("createAgentServer", () => {
  it("welcomes an agent with its token and a valid hello, and lists it online", async () => {
    running = await startAgentServer();
    const result = await exchange(running.url, "token-demo", helloOf());
    expect(WelcomeSchema.parse(result.welcome)).toEqual({
      type: "welcome",
      protocolVersion: PROTOCOL_VERSION,
    });
    expect(running.registry.list()).toMatchObject([{ name: "demo", state: "online" }]);
  });

  it("refuses an unknown token with 401", async () => {
    running = await startAgentServer();
    expect(await exchange(running.url, "wrong", helloOf())).toEqual({ status: 401 });
  });

  it("refuses a hello that names another agent than the token", async () => {
    running = await startAgentServer();
    const result = await exchange(running.url, "token-demo", helloOf({ agent: "other" }));
    expect(result).toEqual({ code: CloseCode.invalidHello });
  });

  it("refuses an incompatible contract version", async () => {
    running = await startAgentServer();
    const hello = helloOf({ protocolVersion: PROTOCOL_VERSION + 1 });
    const result = await exchange(running.url, "token-demo", hello);
    expect(result).toEqual({ code: CloseCode.incompatibleVersion });
  });

  it("refuses a second instance of a connected agent", async () => {
    running = await startAgentServer();
    await exchange(running.url, "token-demo", helloOf());
    const secondInstance = helloOf({ instanceId: "9b2f1c3e-1111-4a2b-8c3d-123456789abc" });
    const result = await exchange(running.url, "token-demo", secondInstance);
    expect(result).toEqual({ code: CloseCode.alreadyConnected });
  });

  it("keeps an agent that answers the pings connected", async () => {
    // Only the heartbeat is faked: the sockets and the hello's timeout stay real.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), true);

    const firstPing = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await firstPing).toBe("ping");
    await roundTrip(agent);

    const secondPing = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await secondPing).toBe("ping");
    expect(running.registry.list()).toMatchObject([{ name: "demo", state: "online" }]);
  });

  it("cuts an agent that did not answer the previous ping", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    running = await startAgentServer();
    const agent = await connectAgent(running.url, "token-demo", helloOf(), false);

    const firstPing = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await firstPing).toBe("ping");
    await roundTrip(agent);

    const cut = nextPingOrClose(agent);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(await cut).toBe(1006);
  });
});
