export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
};

let minLevel: LogLevel = "info";
const history: Array<{ level: LogLevel; tag: string; message: string; time: number }> = [];
export const LOG_HISTORY_LIMIT = 512;

export function setLogLevel(level: LogLevel): void {
  minLevel = level;
}

export function getLogHistory(): ReadonlyArray<{ level: LogLevel; tag: string; message: string; time: number }> {
  return history;
}

export class Logger {
  constructor(public tag: string) {}

  private log(level: LogLevel, message: string, ...args: unknown[]): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[minLevel]) return;
    const text = args.length > 0 ? `${message} ${args.map((a) => stringify(a)).join(" ")}` : message;
    history.push({ level, tag: this.tag, message: text, time: performance.now() });
    if (history.length > LOG_HISTORY_LIMIT) history.shift();
    const line = `[${this.tag}] ${text}`;
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  }

  trace(msg: string, ...args: unknown[]): void { this.log("trace", msg, ...args); }
  debug(msg: string, ...args: unknown[]): void { this.log("debug", msg, ...args); }
  info(msg: string, ...args: unknown[]): void { this.log("info", msg, ...args); }
  warn(msg: string, ...args: unknown[]): void { this.log("warn", msg, ...args); }
  error(msg: string, ...args: unknown[]): void { this.log("error", msg, ...args); }
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export class AssertionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssertionError";
  }
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    const err = new AssertionError(message);
    console.error("ASSERT:", message);
    throw err;
  }
}

export function assertUnreachable(value: never): never {
  throw new AssertionError(`Unhandled case: ${String(value)}`);
}
