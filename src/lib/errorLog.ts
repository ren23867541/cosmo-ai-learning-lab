export type ErrorLogLevel = 'error' | 'warn' | 'info';

export interface ErrorLogEntry {
  id: string;
  timestamp: string;
  level: ErrorLogLevel;
  source: string;
  message: string;
  stack?: string;
  context?: Record<string, string | number | boolean | null>;
}

export const ERROR_LOG_STORAGE_KEY = 'cosmo-3-phase1-error-logs';
const MAX_ERROR_LOGS = 100;

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const DATA_URL_PATTERN = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;
const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

/**
 * 脱敏过滤器（COSMO 3.0 第 6.6 节）：禁止日志落盘明文邮箱、图片 Base64、JWT Token。
 */
export function sanitizeLogText(input: string): string {
  return input
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(DATA_URL_PATTERN, '[REDACTED_IMAGE_DATA_URL]')
    .replace(JWT_PATTERN, '[REDACTED_JWT]');
}

function sanitizeContext(
  context?: Record<string, unknown>
): Record<string, string | number | boolean | null> | undefined {
  if (!context) return undefined;
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(context)) {
    if (typeof value === 'string') {
      clean[key] = sanitizeLogText(value).slice(0, 300);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      clean[key] = value;
    } else if (value !== undefined) {
      clean[key] = sanitizeLogText(String(value)).slice(0, 300);
    }
  }
  return clean;
}

function getSafeStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  if (storage) return storage;
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
    try {
      return globalThis.localStorage;
    } catch {
      return null;
    }
  }
  return null;
}

export function getErrorLogs(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): ErrorLogEntry[] {
  const store = getSafeStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(ERROR_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ErrorLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function logError(
  source: string,
  error: unknown,
  context?: Record<string, unknown>,
  level: ErrorLogLevel = 'error',
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): ErrorLogEntry {
  const errObj = error instanceof Error ? error : null;
  const rawMessage = errObj ? errObj.message : typeof error === 'string' ? error : String(error);
  const rawStack = errObj?.stack;

  const entry: ErrorLogEntry = {
    id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    level,
    source: sanitizeLogText(source),
    message: sanitizeLogText(rawMessage).slice(0, 500),
    stack: rawStack ? sanitizeLogText(rawStack).slice(0, 1200) : undefined,
    context: sanitizeContext(context),
  };

  const store = getSafeStorage(storage);
  if (store) {
    try {
      const existing = getErrorLogs(store);
      const next = [entry, ...existing].slice(0, MAX_ERROR_LOGS);
      store.setItem(ERROR_LOG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors inside logger to avoid recursive crash
    }
  }

  return entry;
}

export function clearErrorLogs(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    store.removeItem(ERROR_LOG_STORAGE_KEY);
  } catch {
    // no-op
  }
}

export function exportErrorLogsJson(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): string {
  const logs = getErrorLogs(storage);
  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      app: 'cosmo-3-phase1',
      note: 'Logs are sanitized against emails, base64 images, and JWT tokens.',
      count: logs.length,
      entries: logs,
    },
    null,
    2
  );
}

let globalHandlersInstalled = false;

export function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    logError('window.onerror', event.error ?? event.message, {
      filename: event.filename || null,
      lineno: event.lineno || 0,
      colno: event.colno || 0,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    logError('window.unhandledrejection', event.reason ?? 'Unhandled Promise Rejection');
  });
}
