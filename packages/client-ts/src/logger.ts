export type LogLevel = "silent" | "error" | "warn" | "info" | "debug";

type LoggerConfig = {
  level: LogLevel;
  enabled: boolean;
};

const levelOrder: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
};

const globalConfig: LoggerConfig = {
  level: "info",
  enabled: true,
};

const resolveEnv = (): string | undefined => {
  const globalAny = globalThis as any;
  if (globalAny?.EMBEDDR_LOG_LEVEL) {
    return String(globalAny.EMBEDDR_LOG_LEVEL);
  }
  const runtimeProcess = globalAny?.process as
    | { env?: Record<string, string | undefined> }
    | undefined;
  if (runtimeProcess?.env) {
    return runtimeProcess.env.EMBEDDR_LOG_LEVEL;
  }
  const metaEnv = (import.meta as any)?.env;
  if (metaEnv?.VITE_EMBEDDR_LOG_LEVEL) {
    return String(metaEnv.VITE_EMBEDDR_LOG_LEVEL);
  }
  return undefined;
};

const normalizeLevel = (value?: string): LogLevel | undefined => {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized in levelOrder) {
    return normalized as LogLevel;
  }
  return undefined;
};

const ensureDefaultLevel = () => {
  const envLevel = normalizeLevel(resolveEnv());
  if (envLevel) {
    globalConfig.level = envLevel;
  }
};

type Logger = {
  error: (...args: Array<any>) => void;
  warn: (...args: Array<any>) => void;
  info: (...args: Array<any>) => void;
  debug: (...args: Array<any>) => void;
};

export const setLogLevel = (level: LogLevel) => {
  globalConfig.level = level;
};

export const setLoggingEnabled = (enabled: boolean) => {
  globalConfig.enabled = enabled;
};

export const createLogger = (namespace: string): Logger => {
  ensureDefaultLevel();
  const prefix = namespace ? `[${namespace}]` : "";
  const shouldLog = (level: LogLevel) =>
    globalConfig.enabled && levelOrder[level] <= levelOrder[globalConfig.level];

  const wrap =
    (level: LogLevel, fn?: (...args: Array<any>) => void) =>
    (...args: Array<any>) => {
      if (!shouldLog(level)) return;
      if (fn) {
        fn(prefix, ...args);
      }
    };

  return {
    error: wrap("error", console.error?.bind(console)),
    warn: wrap("warn", console.warn?.bind(console)),
    info: wrap("info", console.info?.bind(console)),
    debug: wrap("debug", console.debug?.bind(console)),
  };
};
