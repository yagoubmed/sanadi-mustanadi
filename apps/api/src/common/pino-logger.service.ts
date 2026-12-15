import { LoggerService } from '@nestjs/common';
import pino from 'pino';

const isProduction = process.env.NODE_ENV === 'production';

const pinoLogger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  transport: isProduction
    ? undefined
    : {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss.l',
          ignore: 'pid,hostname',
        },
      },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export class PinoLogger implements LoggerService {
  log(message: string, context?: string) {
    pinoLogger.info({ context }, message);
  }

  error(message: string, trace?: string, context?: string) {
    pinoLogger.error({ context, trace }, message);
  }

  warn(message: string, context?: string) {
    pinoLogger.warn({ context }, message);
  }

  debug(message: string, context?: string) {
    pinoLogger.debug({ context }, message);
  }

  verbose(message: string, context?: string) {
    pinoLogger.trace({ context }, message);
  }
}
