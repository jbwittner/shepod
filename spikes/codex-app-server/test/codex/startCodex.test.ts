import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { holdsSecret } from "../../check.ts";
import { type RunningCodex, startCodex } from "../../codex.ts";
import { listSplits, MADE_UP_EMAIL, MADE_UP_JWT } from "../helpers.ts";

/** Where this test makes the prototype write, in place of /out. */
const output = vi.hoisted(() => ({ folder: "" }));

vi.mock(import("../../checks.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  get OUTPUT_FOLDER(): string {
    return output.folder;
  },
}));

/** The home of the owner's login, which this machine lacks: the tests only name it. */
const OWNER_HOME = "/home/node/.codex";

vi.mock(import("node:fs"), async (importOriginal) => {
  const original = await importOriginal();
  /** Makes every folder but the owner's home. */
  function mkdirSync(path: string, options: { recursive: true }): string | undefined {
    let first: string | undefined;
    if (!path.startsWith("/home/node/")) {
      first = original.mkdirSync(path, options);
    }
    return first;
  }
  return { ...original, mkdirSync: mkdirSync as typeof original.mkdirSync };
});

/** What the fake codex tells about its own process. */
const ProbeSchema = z.object({
  argv: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  pid: z.number(),
});

/** Tells whether a process still exists. */
function isAlive(pid: number): boolean {
  let isFound = true;
  try {
    process.kill(pid, 0);
  } catch {
    isFound = false;
  }
  return isFound;
}

describe("startCodex", () => {
  let folder: string;
  let environment: Record<string, string>;
  let stderr: string[];

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "codex-start-"));
    output.folder = join(folder, "out");
    const fake = join(folder, "codex");
    const script = join(import.meta.dirname, "fake-codex.ts");
    writeFileSync(fake, `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 });
    environment = {
      PATH: [folder, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
    };
    stderr = [];
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
      stderr.push(String(text));
      return true;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(folder, { recursive: true });
  });

  /** Starts the fake codex, whose home is in the test's folder. */
  function start(scenario: string, variables: Record<string, string> = {}): Promise<RunningCodex> {
    return startCodex({
      scenario,
      home: join(folder, "home"),
      config: { model_provider: '"fake"', "features.hooks": "false" },
      environment: { ...environment, ...variables },
    });
  }

  /** Reads the messages of a scenario's transcript, in order. */
  function readTranscript(scenario: string): unknown[] {
    const text = readFileSync(join(output.folder, "transcripts", `${scenario}.jsonl`), "utf8");
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line): unknown => JSON.parse(line));
  }

  it("initializes app-server with the experimental API, and records it", async () => {
    const codex = await start("initialize");
    await codex.stop();

    expect(readTranscript("initialize")).toEqual([
      {
        direction: "sent",
        message: {
          id: 1,
          method: "initialize",
          params: {
            clientInfo: { name: "shepod-codex-prototype", title: null, version: "0.0.0" },
            capabilities: { experimentalApi: true, requestAttestation: false },
          },
        },
      },
      { direction: "received", message: { id: 1, result: {} } },
      { direction: "sent", message: { method: "initialized" } },
    ]);
  });

  it("gives the settings as -c options, and only the variables it names", async () => {
    vi.stubEnv("SHEPOD_PROBE", "of the parent");
    const codex = await start("environment", { FAKE_API_KEY: "made-up" });
    const probe = ProbeSchema.parse(await codex.client.request("probe", {}));
    await codex.stop();

    expect(probe.argv).toEqual([
      "app-server",
      "-c",
      'model_provider="fake"',
      "-c",
      "features.hooks=false",
    ]);
    expect(probe.env).toMatchObject({
      PATH: environment.PATH,
      HOME: process.env.HOME,
      CODEX_HOME: join(folder, "home"),
      FAKE_API_KEY: "made-up",
    });
    expect(probe.env).not.toHaveProperty("SHEPOD_PROBE");
  });

  it("creates the home it gives to Codex", async () => {
    const codex = await start("home");
    await codex.stop();

    expect(existsSync(join(folder, "home"))).toBe(true);
  });

  it("ends the process on stop, even when stopped twice", async () => {
    const codex = await start("stop");
    const { pid } = ProbeSchema.parse(await codex.client.request("probe", {}));

    await codex.stop();
    await codex.stop();

    expect(isAlive(pid)).toBe(false);
  });

  it("kills a process that does not end by itself, and what it started", async () => {
    const codex = await start("stubborn", { FAKE_MODE: "stubborn" });
    const { pid } = ProbeSchema.parse(await codex.client.request("probe", {}));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const stopping = codex.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    await stopping;

    expect(isAlive(pid)).toBe(false);
    expect(isAlive(-pid)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(stderr.join("")).toContain("killed");
  });

  it.each([{ home: OWNER_HOME }, { home: `${OWNER_HOME}/` }, {}])(
    "leaves a minute to a process that may be renewing the owner's session: %j",
    async (place) => {
      const codex = await startCodex({
        scenario: "owner",
        environment: { ...environment, FAKE_MODE: "stubborn" },
        ...place,
      });
      const { pid } = ProbeSchema.parse(await codex.client.request("probe", {}));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

      const stopping = codex.stop();
      await vi.advanceTimersByTimeAsync(20_000);
      await vi.advanceTimersByTimeAsync(59_999);
      const wasAliveBefore = isAlive(-pid);
      await vi.advanceTimersByTimeAsync(1);
      await stopping;

      expect(wasAliveBefore).toBe(true);
      expect(isAlive(-pid)).toBe(false);
    },
  );

  it("keeps talking to the owner's Codex for 20 s, since it drops a renewal 30 s after its input ends", async () => {
    const codex = await startCodex({ scenario: "held", home: OWNER_HOME, environment });
    const { pid } = ProbeSchema.parse(await codex.client.request("probe", {}));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const stopping = codex.stop();
    await vi.advanceTimersByTimeAsync(19_999);
    const answer = await codex.client.request("probe", {});
    await vi.advanceTimersByTimeAsync(1);
    await stopping;

    expect(answer).toMatchObject({ pid });
    expect(isAlive(pid)).toBe(false);
  });

  it("gives up an initialize without an answer after the time asked for, then ends it", async () => {
    const starting = startCodex({
      scenario: "silent",
      home: join(folder, "home"),
      environment: { ...environment, FAKE_MODE: "silent" },
      initializeTimeoutMs: 1_000,
    });

    await expect(starting).rejects.toThrow("no answer to initialize in 1000 ms");
  });

  it("keeps in one transcript every process of a scenario", async () => {
    const first = await start("restart");
    await first.stop();
    const second = await start("restart");
    await second.stop();

    expect(readTranscript("restart")).toHaveLength(6);
  });

  it("redacts what it writes", async () => {
    const codex = await start("redacted");
    await codex.client.request("stream", { deltas: [`write to ${MADE_UP_EMAIL} now`] });
    await codex.stop();

    const text = readFileSync(join(output.folder, "transcripts", "redacted.jsonl"), "utf8");
    expect(text).toContain("write to <redacted> now");
    expect(text).not.toContain("jane");
    expect(holdsSecret(text)).toBe(false);
  });

  it("writes no transcript when a secret is cut over two deltas, and quotes nothing", async () => {
    const codex = await start("leak");
    const { pid } = ProbeSchema.parse(await codex.client.request("probe", {}));
    await codex.client.request("stream", { deltas: listSplits(MADE_UP_JWT)[30] });

    await expect(codex.stop()).rejects.toThrow(
      /^transcripts\/leak\.jsonl may hold a secret: not written$/,
    );
    expect(existsSync(join(output.folder, "transcripts", "leak.jsonl"))).toBe(false);
    expect(isAlive(pid)).toBe(false);
  });

  it.each([
    "item/commandExecution/requestApproval",
    "item/fileChange/requestApproval",
    "item/permissions/requestApproval",
    "applyPatchApproval",
    "execCommandApproval",
  ])("refuses %s, and notes it", async (method) => {
    const codex = await start("approval");
    const error = await codex.client.request("ask", { method });
    await codex.stop();

    expect(error).toEqual({ code: -32603, message: "The prototype approves nothing." });
    expect(stderr.join("")).toContain(`approval refused: ${method}\n`);
  });

  it("passes on what app-server complains about, redacted", async () => {
    const codex = await start("complaint");
    await codex.client.request("complain", { text: `no sandbox for ${MADE_UP_EMAIL}` });
    await codex.stop();

    expect(stderr.join("")).toContain("no sandbox for <redacted>\n");
  });

  it("rejects when app-server dies during initialize", async () => {
    await expect(start("dies", { FAKE_MODE: "dies" })).rejects.toThrow(
      "app-server stopped during initialize",
    );
  });

  it("rejects with the refusal of initialize, even when the transcript is refused too", async () => {
    await expect(start("refused", { FAKE_MODE: "refuses" })).rejects.toMatchObject({
      message: "not today",
      code: -32600,
      method: "initialize",
    });
    expect(stderr.join("")).toContain("transcripts/refused.jsonl may hold a secret: not written\n");
  });

  it("rejects when there is no codex to start, and says why", async () => {
    await expect(start("missing", { PATH: join(folder, "nowhere") })).rejects.toThrow(
      "app-server stopped during initialize",
    );
    expect(stderr.join("")).toContain("ENOENT");
  });
});
