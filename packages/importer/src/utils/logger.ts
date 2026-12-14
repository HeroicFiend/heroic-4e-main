export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
let minLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel) { minLevel = level; }

function ts(): string { return new Date().toISOString(); }

function shouldLog(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[minLevel];
}

export function debug(msg: string, ctx?: Record<string, unknown>) {
  if (shouldLog('debug')) console.log(`${ts()} [DEBUG] ${msg}`, ctx ?? '');
}
export function info(msg: string, ctx?: Record<string, unknown>) {
  if (shouldLog('info')) console.log(`${ts()} [INFO]  ${msg}`, ctx ?? '');
}
export function warn(msg: string, ctx?: Record<string, unknown>) {
  if (shouldLog('warn')) console.warn(`${ts()} [WARN]  ${msg}`, ctx ?? '');
}
export function error(msg: string, ctx?: Record<string, unknown>) {
  if (shouldLog('error')) console.error(`${ts()} [ERROR] ${msg}`, ctx ?? '');
}
