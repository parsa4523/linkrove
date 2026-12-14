export type LogLevel = "debug" | "error" | "info";

export interface LogEntry {
  at: string;
  id: number;
  level: LogLevel;
  message: string;
}

export interface RingLogger {
  debug: (message: string) => void;
  entries: () => LogEntry[];
  error: (message: string) => void;
  info: (message: string) => void;
}

/**
 * Tiny in-memory ring logger for the service worker. Kept instead of
 * console.log so the popup can surface recent diagnostics.
 */
export const createRingLogger = (
  capacity: number,
  nowIso: () => string
): RingLogger => {
  const buffer: LogEntry[] = [];
  let nextId = 1;

  const push = (level: LogLevel, message: string): void => {
    buffer.push({ at: nowIso(), id: nextId, level, message });
    nextId += 1;
    while (buffer.length > capacity) {
      buffer.shift();
    }
  };

  return {
    debug: (message: string): void => {
      push("debug", message);
    },
    entries: (): LogEntry[] => [...buffer],
    error: (message: string): void => {
      push("error", message);
    },
    info: (message: string): void => {
      push("info", message);
    },
  };
};
