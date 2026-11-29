import pino, { type Logger as PinoLogger } from 'pino';
import type { ServerConfig } from '../config.js';

export type Logger = PinoLogger;

export interface AppLogger {
  readonly info?: (obj: Record<string, unknown>, msg?: string) => void;
  readonly warn?: (obj: Record<string, unknown>, msg?: string) => void;
  readonly error?: (obj: Record<string, unknown>, msg?: string) => void;
  readonly debug?: (obj: Record<string, unknown>, msg?: string) => void;
}

const LOGGER_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'headers.authorization',
  'headers.cookie',
  'headers["x-api-key"]',
  '*.apiKey',
  '*.api_key',
  '*.token',
  '*.secret',
  '*.passcode',
  '*.authorization',
  'body.imageBase64',
  '*.imageBase64',
  '*.image_url',
  '*.b64_json',
];

export function createLogger(config: ServerConfig): Logger {
  return pino({
    level: config.logLevel,
    redact: {
      paths: [...LOGGER_REDACT_PATHS],
      censor: '[REDACTED]',
    },
    base: {
      service: 'fingertip-server',
      env: config.nodeEnv,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
