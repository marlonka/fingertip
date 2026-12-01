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
const MIN_PRODUCTION_JUDGE_PASSCODE_LENGTH = 12;

export const DEFAULT_TRUST_PROXY_CIDRS: readonly string[] = [
  '127.0.0.1/32', '::1/128', '10.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7',
];

const CAPACITOR_ORIGINS = ['https://localhost', 'capacitor://localhost'] as const;
const DEV_LOCAL_ORIGINS = ['http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000', 'http://127.0.0.1:5173'] as const;
const VALID_LOG_LEVELS = new Set<string>(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);
const ALLOWED_ORIGIN_PROTOCOLS = new Set(['https:', 'http:', 'capacitor:']);

const parseCommaList = (raw: string | undefined): string[] =>
  raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    return ALLOWED_ORIGIN_PROTOCOLS.has(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

function parsePort(raw: string | undefined): number {
  if (!raw) return 3000;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT configuration: expected integer 1..65535, received "${raw}".`);
  }
  return parsed;
}

function parseEspressoBaseUrl(raw: string | undefined, nodeEnv: NodeEnvMode): string | undefined {
  if (!raw || PLACEHOLDER_HOST_RE.test(raw)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('ESPRESSO_BASE_URL must be a valid URL.');
  }
  if (parsed.username || parsed.password) throw new Error('ESPRESSO_BASE_URL must not contain embedded credentials.');
  const isLocalHttp =
    nodeEnv !== 'production' && parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocalHttp) throw new Error('ESPRESSO_BASE_URL must use https://.');
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const envMap = new Map<string, string>(
    Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string')
  );
  const opt = (key: string): string | undefined => {
    const v = envMap.get(key)?.trim();
    return v && !PLACEHOLDER_RE.test(v) ? v : undefined;
  };

  const rawEnv = envMap.get('NODE_ENV')?.trim();
  const nodeEnv: NodeEnvMode = rawEnv === 'production' || rawEnv === 'test' ? rawEnv : 'development';
  const port = parsePort(envMap.get('PORT')?.trim());
  const rawAppOrigin = envMap.get('APP_ORIGIN')?.trim() || `http://localhost:${String(port)}`;
  const appOrigin = normalizeOrigin(rawAppOrigin);
  if (!appOrigin) throw new Error(`Invalid APP_ORIGIN URL: "${rawAppOrigin}".`);

  const originSet = new Set<string>([appOrigin, ...CAPACITOR_ORIGINS, ...(nodeEnv !== 'production' ? DEV_LOCAL_ORIGINS : [])]);
  for (const extra of parseCommaList(envMap.get('EXTRA_ALLOWED_ORIGINS'))) {
    const normalized = normalizeOrigin(extra);
    if (normalized) originSet.add(normalized);
  }

  const judgePasscode = opt('JUDGE_PASSCODE');
  if (judgePasscode !== undefined && nodeEnv === 'production' && judgePasscode.length < MIN_PRODUCTION_JUDGE_PASSCODE_LENGTH) {
    throw new Error(`JUDGE_PASSCODE must be at least ${String(MIN_PRODUCTION_JUDGE_PASSCODE_LENGTH)} characters in production.`);
  }

  const rawDbPath = envMap.get('DB_PATH')?.trim() || './data/fingertip.sqlite';
  const configuredCidrs = parseCommaList(envMap.get('TRUST_PROXY_CIDRS'));
  const rawLogLevel = envMap.get('LOG_LEVEL')?.trim();

  return {
    nodeEnv,
    port,
    host: envMap.get('HOST')?.trim() || '0.0.0.0',
    appOrigin,
    allowedOrigins: Array.from(originSet),
    dbPath: rawDbPath === ':memory:' ? ':memory:' : resolve(rawDbPath),
    webDistDir: resolve(envMap.get('WEB_DIST_DIR')?.trim() || './apps/web/dist'),
    trustProxyCidrs: configuredCidrs.length > 0 ? configuredCidrs : DEFAULT_TRUST_PROXY_CIDRS,
    stageHostSecret: opt('STAGE_HOST_SECRET'),
    judgePasscode,
    espressoBaseUrl: parseEspressoBaseUrl(opt('ESPRESSO_BASE_URL'), nodeEnv),
    espressoApiKey: opt('ESPRESSO_API_KEY'),
    gradiumApiKey: opt('GRADIUM_API_KEY'),
    geminiApiKey: opt('GEMINI_API_KEY'),
    tavilyApiKey: opt('TAVILY_API_KEY'),
    logLevel: rawLogLevel && VALID_LOG_LEVELS.has(rawLogLevel) ? (rawLogLevel as LogLevel) : nodeEnv === 'test' ? 'silent' : 'info',
  };
}
