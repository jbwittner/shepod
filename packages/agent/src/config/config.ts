import {
  AgentNameSchema,
  AgentProvider,
  AgentProviderEnv,
  type AgentProviderValue,
  isModelOf,
  ModelNameSchema,
  QUESTION_TIMEOUT_MAX_SECONDS,
} from "@jbwittner/shepod-common";

/** Environment variables of the agent's configuration: names and addresses; its secrets are in secrets.ts. */
export const AgentEnv = {
  agentName: "SHEPOD_AGENT_NAME",
  coreUrl: "SHEPOD_CORE_URL",
  httpPort: "SHEPOD_HTTP_PORT",
  questionTimeout: "SHEPOD_QUESTION_TIMEOUT",
  provider: AgentProviderEnv.provider,
  model: AgentProviderEnv.model,
  /** Read by Codex itself, which keeps its login in this folder. */
  codexHome: "CODEX_HOME",
  /** Read by Claude Code itself, which keeps its sessions and its login in this folder. */
  claudeConfigDir: "CLAUDE_CONFIG_DIR",
} as const;

/** The providers whose driver this agent has: the only ones that SHEPOD_PROVIDER may name. */
export const AVAILABLE_PROVIDERS: AgentProviderValue[] = [
  AgentProvider.claudeCode,
  AgentProvider.codex,
];

/** Address of the core's WebSocket when SHEPOD_CORE_URL is not set: a core on the same machine. */
export const DEFAULT_CORE_URL = "ws://localhost:8081";

/** What the address of a WebSocket may start with: those that the ws library takes for one. */
const WEBSOCKET_PROTOCOLS = ["ws:", "wss:", "http:", "https:"];

/** Port of the agent's HTTP API when SHEPOD_HTTP_PORT is not set. */
export const DEFAULT_HTTP_PORT = 8082;

/** Seconds a question waits for the user when SHEPOD_QUESTION_TIMEOUT is not set. */
export const DEFAULT_QUESTION_TIMEOUT_SECONDS = 300;

/** Shortest time limit of a question, in seconds: less would not let the user read it. */
export const QUESTION_TIMEOUT_MIN_SECONDS = 30;

/** Value of SHEPOD_QUESTION_TIMEOUT for an agent that never asks. */
export const NO_QUESTION = 0;

/** Value of SHEPOD_QUESTION_TIMEOUT for a question that waits until an answer or a stop. */
export const NO_TIME_LIMIT = "never";

/** A whole number written with digits only, unlike what Number() accepts. */
const DIGITS_PATTERN = /^\d+$/;

/** Lowest valid TCP port number. */
const MIN_PORT = 1;

/** Highest valid TCP port number. */
const MAX_PORT = 65535;

/** Seconds a question waits for the user: NO_QUESTION when the agent never asks, or no limit. */
export type QuestionTimeout = number | typeof NO_TIME_LIMIT;

/** The agent's configuration, read once at startup. */
export type AgentConfig = {
  /** The agent's name, the same as in the core's SHEPOD_CORE_TOKENS. */
  agent: string;
  /** Address of the core's WebSocket (port 8081); undefined when the variable is wrong. */
  coreUrl: string | undefined;
  /** Port of the agent's HTTP API: /livez, /readyz, /status. */
  httpPort: number;
  /** How long a question waits for the user; undefined when the variable is wrong. */
  questionTimeout: QuestionTimeout | undefined;
  /** Whose agent runs the turns; undefined when the variable is missing or wrong. */
  provider: AgentProviderValue | undefined;
  /** The model of the turns that name none; undefined when the variable is missing or wrong. */
  model: string | undefined;
  /** The folder that CODEX_HOME gives to Codex; undefined when it is ~/.codex, its default one. */
  codexHome: string | undefined;
  /** The folder that CLAUDE_CONFIG_DIR gives to Claude Code; undefined when it is ~/.claude. */
  claudeConfigDir: string | undefined;
};

/** Reads the agent's configuration from the environment; throws on an invalid name or port. */
export function readConfig(env: NodeJS.ProcessEnv): AgentConfig {
  const agent = AgentNameSchema.safeParse(env[AgentEnv.agentName]);
  if (!agent.success) {
    const rule = "a DNS label (lowercase letters, digits and dashes)";
    throw new Error(`${AgentEnv.agentName} must be set to ${rule}`);
  }
  const provider = readProvider(env);
  const config: AgentConfig = {
    agent: agent.data,
    coreUrl: readCoreUrl(env),
    httpPort: readPort(env, AgentEnv.httpPort, DEFAULT_HTTP_PORT),
    questionTimeout: readQuestionTimeout(env),
    provider,
    model: readModel(env, provider),
    codexHome: readText(env, AgentEnv.codexHome),
    claudeConfigDir: readText(env, AgentEnv.claudeConfigDir),
  };
  return config;
}

/** The address of the core, on this machine when not set; undefined when no WebSocket can be opened with it. */
export function readCoreUrl(env: NodeJS.ProcessEnv): string | undefined {
  let coreUrl: string | undefined;
  const text = readText(env, AgentEnv.coreUrl) ?? DEFAULT_CORE_URL;
  const url = URL.parse(text);
  if (url !== null) {
    // The library refuses a fragment.
    const isWebSocket = WEBSOCKET_PROTOCOLS.includes(url.protocol) && url.hash === "";
    if (isWebSocket) {
      coreUrl = text;
    }
  }
  return coreUrl;
}

/** How long a question waits for the user, 300 seconds when not set; undefined for a wrong value. */
export function readQuestionTimeout(env: NodeJS.ProcessEnv): QuestionTimeout | undefined {
  let timeout: QuestionTimeout | undefined;
  const text = readText(env, AgentEnv.questionTimeout);
  if (text === undefined) {
    timeout = DEFAULT_QUESTION_TIMEOUT_SECONDS;
  } else if (text === NO_TIME_LIMIT) {
    timeout = NO_TIME_LIMIT;
  } else if (DIGITS_PATTERN.test(text)) {
    const seconds = Number(text);
    const isWithinLimits =
      seconds >= QUESTION_TIMEOUT_MIN_SECONDS && seconds <= QUESTION_TIMEOUT_MAX_SECONDS;
    if (seconds === NO_QUESTION || isWithinLimits) {
      timeout = seconds;
    }
  }
  return timeout;
}

/** Whose agent runs the turns; undefined when not set, unknown, or without a driver here. */
export function readProvider(env: NodeJS.ProcessEnv): AgentProviderValue | undefined {
  const text = readText(env, AgentEnv.provider);
  return AVAILABLE_PROVIDERS.find((provider) => provider === text);
}

/**
 * The default model; undefined when not set, or not the full name of a model of this provider.
 * Without a provider, any name of the right form is kept: only the provider is then to correct.
 */
export function readModel(
  env: NodeJS.ProcessEnv,
  provider: AgentProviderValue | undefined,
): string | undefined {
  let model: string | undefined;
  // First, since it limits the length: the contract would refuse the hello, and the agent not start.
  const name = ModelNameSchema.safeParse(readText(env, AgentEnv.model));
  if (name.success) {
    const suitsProvider = provider === undefined || isModelOf(provider, name.data);
    if (suitsProvider) {
      model = name.data;
    }
  }
  return model;
}

/** The value of an environment variable; undefined when it is missing or empty. */
function readText(env: NodeJS.ProcessEnv, name: string): string | undefined {
  let value: string | undefined;
  const raw = env[name];
  if (raw !== undefined && raw !== "") {
    value = raw;
  }
  return value;
}

/** A port read from the environment; the fallback when not set, an error when not a valid port. */
function readPort(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  let port = fallback;
  const text = readText(env, name);
  if (text !== undefined) {
    const parsed = Number(text);
    const isValidPort = Number.isInteger(parsed) && parsed >= MIN_PORT && parsed <= MAX_PORT;
    if (!isValidPort) {
      throw new Error(`invalid ${name}: ${text}`);
    }
    port = parsed;
  }
  return port;
}
