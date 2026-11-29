import { resolve } from 'node:path';

export type NodeEnvMode = 'development' | 'production' | 'test';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface ServerConfig {
  readonly nodeEnv: NodeEnvMode;
  readonly port: number;
  readonly host: string;
  readonly appOrigin: string;
  readonly allowedOrigins: readonly string[];
  readonly dbPath: string;
  readonly webDistDir: string;
  readonly trustProxyCidrs: readonly string[];
  readonly stageHostSecret: string | undefined;
  readonly judgePasscode: string | undefined;
  readonly espressoBaseUrl: string | undefined;
  readonly espressoApiKey: string | undefined;
  readonly gradiumApiKey: string | undefined;
  readonly geminiApiKey: string | undefined;
  readonly tavilyApiKey: string | undefined;
  readonly logLevel: LogLevel;
}

const PLACEHOLDER_RE = /^(?:replace[_-]with[_-]|your[_-]|changeme|example[_-])/i;
const PLACEHOLDER_HOST_RE = /replace[-_]with[-_]/i;

export const DEFAULT_TRUST_PROXY_CIDRS: readonly string[] = [
  '127.0.0.1/32',
  '::1/128',
  '10.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  'fc00::/7',
];

const CAPACITOR_ORIGINS: readonly string[] = [
  'https://localhost',
  'capacitor://localhost',
];

const DEV_LOCAL_ORIGINS: readonly string[] = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
];

const VALID_LOG_LEVELS = new Set<string>([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);

function toEnvMap(env: NodeJS.ProcessEnv): Map<string, string> {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') {
      map.set(key, value);
    }
  }
  return map;
}

function readOptionalValue(envMap: Map<string, string>, key: string): string | undefined {
  const raw = envMap.get(key)?.trim();
  if (!raw || raw.length === 0) {
    return undefined;
  }
  if (PLACEHOLDER_RE.test(raw)) {
    return undefined;
  }
  return raw;
}

const MIN_PRODUCTION_JUDGE_PASSCODE_LENGTH = 12;

/**
 * The per-IP unlock limiter slows guessing but cannot protect a short passcode from many
 * addresses, so production refuses to start with one rather than run with a guessable gate.
 */
function readJudgePasscode(envMap: Map<string, string>, nodeEnv: NodeEnvMode): string | undefined {
  const passcode = readOptionalValue(envMap, 'JUDGE_PASSCODE');
  if (
    passcode !== undefined &&
    nodeEnv === 'production' &&
    passcode.length < MIN_PRODUCTION_JUDGE_PASSCODE_LENGTH
  ) {
    throw new Error(
      `JUDGE_PASSCODE must be at least ${String(MIN_PRODUCTION_JUDGE_PASSCODE_LENGTH)} characters in production.`
    );
  }
  return passcode;
}

function parseNodeEnv(raw: string | undefined): NodeEnvMode {
  if (raw === 'production' || raw === 'test' || raw === 'development') {
    return raw;
  }
  return 'development';
}

function parsePort(raw: string | undefined): number {
  if (!raw) {
    return 3000;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT configuration: expected integer 1..65535, received "${raw}".`);
  }
  return parsed;
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' &&
      parsed.protocol !== 'http:' &&
      parsed.protocol !== 'capacitor:'
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function parseEspressoBaseUrl(raw: string | undefined, nodeEnv: NodeEnvMode): string | undefined {
  if (!raw || PLACEHOLDER_HOST_RE.test(raw)) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('ESPRESSO_BASE_URL must be a valid URL.');
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error('ESPRESSO_BASE_URL must not contain embedded credentials.');
  }
  const isLocalHttp =
    nodeEnv !== 'production' &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('ESPRESSO_BASE_URL must use https://.');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

function parseCommaList(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseLogLevel(raw: string | undefined, nodeEnv: NodeEnvMode): LogLevel {
  if (raw && VALID_LOG_LEVELS.has(raw)) {
    return raw as LogLevel;
  }
  if (nodeEnv === 'test') {
    return 'silent';
  }
  return 'info';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const envMap = toEnvMap(env);
  const nodeEnv = parseNodeEnv(envMap.get('NODE_ENV')?.trim());
  const port = parsePort(envMap.get('PORT')?.trim());
  const host = envMap.get('HOST')?.trim() || '0.0.0.0';

  const rawAppOrigin = envMap.get('APP_ORIGIN')?.trim() || `http://localhost:${String(port)}`;
  const appOrigin = normalizeOrigin(rawAppOrigin);
  if (!appOrigin) {
    throw new Error(`Invalid APP_ORIGIN URL: "${rawAppOrigin}".`);
  }

  const originSet = new Set<string>([appOrigin, ...CAPACITOR_ORIGINS]);
  if (nodeEnv !== 'production') {
    for (const devOrigin of DEV_LOCAL_ORIGINS) {
      originSet.add(devOrigin);
    }
  }
  for (const extra of parseCommaList(envMap.get('EXTRA_ALLOWED_ORIGINS'))) {
    const normalized = normalizeOrigin(extra);
    if (normalized) {
      originSet.add(normalized);
    }
  }

  const rawDbPath = envMap.get('DB_PATH')?.trim() || './data/fingertip.sqlite';
  const dbPath = rawDbPath === ':memory:' ? ':memory:' : resolve(rawDbPath);

  const rawWebDistDir = envMap.get('WEB_DIST_DIR')?.trim() || './apps/web/dist';
  const webDistDir = resolve(rawWebDistDir);

  const configuredCidrs = parseCommaList(envMap.get('TRUST_PROXY_CIDRS'));
  const trustProxyCidrs =
    configuredCidrs.length > 0 ? configuredCidrs : DEFAULT_TRUST_PROXY_CIDRS;

  return {
    nodeEnv,
    port,
    host,
    appOrigin,
    allowedOrigins: Array.from(originSet),
    dbPath,
    webDistDir,
    trustProxyCidrs,
    stageHostSecret: readOptionalValue(envMap, 'STAGE_HOST_SECRET'),
    judgePasscode: readJudgePasscode(envMap, nodeEnv),
    espressoBaseUrl: parseEspressoBaseUrl(readOptionalValue(envMap, 'ESPRESSO_BASE_URL'), nodeEnv),
    espressoApiKey: readOptionalValue(envMap, 'ESPRESSO_API_KEY'),
    gradiumApiKey: readOptionalValue(envMap, 'GRADIUM_API_KEY'),
    geminiApiKey: readOptionalValue(envMap, 'GEMINI_API_KEY'),
    tavilyApiKey: readOptionalValue(envMap, 'TAVILY_API_KEY'),
    logLevel: parseLogLevel(envMap.get('LOG_LEVEL')?.trim(), nodeEnv),
  };
}
