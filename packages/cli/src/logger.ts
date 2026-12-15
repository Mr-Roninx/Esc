import pino from 'pino'

export interface LoggerOptions {
  level?: string
  correlationId?: string
}

export function createLogger(options: LoggerOptions = {}): pino.Logger {
  const defaultOptions: pino.LoggerOptions = {
    level: options.level || 'info',
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    base: options.correlationId ? { correlationId: options.correlationId } : undefined,
  }

  const logger = pino(defaultOptions)

  return logger
}

export function logInfo(logger: pino.Logger, message: string, context?: Record<string, unknown>): void {
  if (context) {
    logger.info(context, message)
  } else {
    logger.info(message)
  }
}

export function logError(logger: pino.Logger, error: Error, context?: Record<string, unknown>): void {
  logger.error({ err: error, ...context }, error.message)
}

export function logDebug(logger: pino.Logger, message: string, context?: Record<string, unknown>): void {
  if (process.env.ESC_DEBUG === 'true') {
    if (context) {
      logger.debug(context, message)
    } else {
      logger.debug(message)
    }
  }
}