import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { env } from './common/env';
import { AllExceptionsFilter } from './common/all-exceptions.filter';

async function bootstrap(): Promise<void> {
  const allowedOrigins = new Set(env.webOrigins);
  const app = await NestFactory.create(AppModule, {
    cors: {
      origin: (origin, callback) => {
        // Requests without an Origin header (curl, server-to-server, same-origin)
        // are not subject to browser CORS checks.
        if (!origin || allowedOrigins.has(origin)) callback(null, true);
        else callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
    },
  });
  app.use(helmet());
  const httpLogger = new Logger('HTTP');
  app.use((req: any, res: any, next: () => void) => {
    const incoming = req.headers['x-correlation-id'];
    const correlationId = typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,120}$/.test(incoming)
      ? incoming
      : randomUUID();
    res.setHeader('x-correlation-id', correlationId);
    const started = Date.now();
    res.on('finish', () => {
      httpLogger.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms correlationId=${correlationId}`);
    });
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.setGlobalPrefix('api');

  const swagger = new DocumentBuilder()
    .setTitle('Sanadi Mustanadi API')
    .setDescription('Multilingual digital library and collaborative translation ecosystem')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swagger));

  await app.listen(env.apiPort);
  new Logger('SanadiAPI').log(`API listening on http://localhost:${env.apiPort}/api (docs: /api/docs)`);
}

void bootstrap();
