export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: any;
}

const MAX_LOGS = 1000;
export const LOGS_STORAGE_KEY = 'pingounota_logs';
const LOG_SERVER_URL = 'http://127.0.0.1:3210/log';

let memoryLogs: LogEntry[] = [];
let isHydrated = false;
let isInterceptingConsole = false;
let isInsideLogger = false;

async function hydrateFromStorage(): Promise<void> {
  if (isHydrated) return;
  if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
    try {
      const data = await chrome.storage.local.get(LOGS_STORAGE_KEY);
      if (Array.isArray(data?.[LOGS_STORAGE_KEY])) {
        // Merge or replace
        const stored = data[LOGS_STORAGE_KEY] as LogEntry[];
        memoryLogs = [...stored, ...memoryLogs].slice(-MAX_LOGS);
      }
    } catch {
      // Ignore storage read error
    }
  }
  isHydrated = true;
}

function recordEntryOnly(level: LogLevel, message: string, context?: any): LogEntry {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(context !== undefined ? { context } : {}),
  };

  memoryLogs.push(entry);
  if (memoryLogs.length > MAX_LOGS) {
    memoryLogs.splice(0, memoryLogs.length - MAX_LOGS);
  }

  // Persist to chrome.storage.local asynchronously
  if (typeof chrome !== 'undefined' && chrome.storage?.local?.set) {
    chrome.storage.local.set({ [LOGS_STORAGE_KEY]: memoryLogs }).catch(() => {});
  }

  // Non-blocking auto-forward to local server
  if (typeof fetch !== 'undefined') {
    try {
      fetch(LOG_SERVER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      }).catch(() => {});
    } catch {
      // Ignore network errors when log-server is not running
    }
  }

  return entry;
}

function pushLogEntry(level: LogLevel, message: string, context?: any): LogEntry {
  const entry = recordEntryOnly(level, message, context);

  // Also output to console
  const consoleMethod = console[level] || console.log;
  isInsideLogger = true;
  try {
    if (context !== undefined) {
      consoleMethod(`[PingouNota:${level.toUpperCase()}] ${message}`, context);
    } else {
      consoleMethod(`[PingouNota:${level.toUpperCase()}] ${message}`);
    }
  } finally {
    isInsideLogger = false;
  }

  return entry;
}

export function installConsoleLoggerInterceptor(): void {
  if (isInterceptingConsole || typeof console === 'undefined') {
    return;
  }
  isInterceptingConsole = true;

  const levels: LogLevel[] = ['info', 'warn', 'error', 'debug'];
  for (const level of levels) {
    const orig = (console[level] || console.log).bind(console);
    console[level] = (...args: any[]) => {
      orig(...args);
      if (!isInsideLogger) {
        try {
          const formatted = args
            .map((arg) => {
              if (typeof arg === 'string') return arg;
              try {
                return JSON.stringify(arg);
              } catch {
                return String(arg);
              }
            })
            .join(' ');
          recordEntryOnly(level, formatted);
        } catch {
          // Never throw from console interceptor
        }
      }
    };
  }
}

export const logger = {
  info(message: string, context?: any): LogEntry {
    return pushLogEntry('info', message, context);
  },
  warn(message: string, context?: any): LogEntry {
    return pushLogEntry('warn', message, context);
  },
  error(message: string, context?: any): LogEntry {
    return pushLogEntry('error', message, context);
  },
  debug(message: string, context?: any): LogEntry {
    return pushLogEntry('debug', message, context);
  },
};

export function formatLogEntry(entry: LogEntry): string {
  let ctxStr = '';
  if (entry.context !== undefined) {
    try {
      ctxStr = ` ${typeof entry.context === 'object' ? JSON.stringify(entry.context) : String(entry.context)}`;
    } catch {
      ctxStr = ' [Unserializable Context]';
    }
  }
  return `[${entry.timestamp}] [${entry.level.toUpperCase()}] ${entry.message}${ctxStr}`;
}

export async function getRecentLogs(): Promise<LogEntry[]> {
  await hydrateFromStorage();
  return [...memoryLogs];
}

export async function exportLogsAsText(): Promise<string> {
  const logs = await getRecentLogs();
  if (logs.length === 0) {
    return `[${new Date().toISOString()}] [INFO] Nenhum registro de log encontrado.`;
  }
  return logs.map(formatLogEntry).join('\n');
}

export async function downloadLogFile(filename = 'pingounota.log'): Promise<void> {
  const text = await exportLogsAsText();
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return;
  }

  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function clearLogs(): Promise<void> {
  memoryLogs = [];
  isHydrated = true;
  if (typeof chrome !== 'undefined' && chrome.storage?.local?.remove) {
    try {
      await chrome.storage.local.remove(LOGS_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}

export function _resetMemoryLogsForTesting(): void {
  memoryLogs = [];
  isHydrated = false;
}
