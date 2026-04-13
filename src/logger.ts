type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG'

function timestamp(): string {
  return new Date().toISOString()
}

function format(level: LogLevel, tag: string, message: string, data?: unknown): string {
  const base = `[${timestamp()}] [${level}] [${tag}] ${message}`
  if (data === undefined) return base
  const serialized = typeof data === 'string' ? data : JSON.stringify(data, null, 0)
  return `${base} ${serialized}`
}

export const logger = {
  info(tag: string, message: string, data?: unknown): void {
    console.log(format('INFO', tag, message, data))
  },
  warn(tag: string, message: string, data?: unknown): void {
    console.warn(format('WARN', tag, message, data))
  },
  error(tag: string, message: string, data?: unknown): void {
    console.error(format('ERROR', tag, message, data))
  },
  debug(tag: string, message: string, data?: unknown): void {
    if (process.env.LOG_LEVEL === 'debug') {
      console.log(format('DEBUG', tag, message, data))
    }
  },
}
