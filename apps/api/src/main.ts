import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import express from 'express';
import { AppModule } from './app.module';
import { env } from './common/env';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { initTelemetry } from './common/telemetry';

// initTelemetry(); // Disabled for local testing

function validateProductionSecrets(): void {
  if (process.env.NODE_ENV === 'production') {
    const jwtSecret = process.env.JWT_SECRET ?? '';
    if (
      !jwtSecret ||
      jwtSecret === 'change-this-to-a-long-random-secret-in-production' ||
      jwtSecret === 'dev-only-secret-change-me' ||
      jwtSecret.length < 32
    ) {
      console.error(
        'FATAL: JWT_SECRET must be set to a strong random value (min 32 chars) in production. Current value is insecure.',
      );
      process.exit(1);
    }
  }
}

async function bootstrap(): Promise<void> {
  validateProductionSecrets();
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
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          // 'self' covers same-origin (/api behind Nginx/Caddy). Add explicit origins for dev/local.
          connectSrc: ["'self'", ...env.webOrigins, ...env.webOrigins.map((o) => o.replace(/^http/, 'ws'))],
        },
      },
    }),
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use((req: any, res: any, next: () => void) => {
    const incoming = req.headers['x-correlation-id'];
    const correlationId = typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,120}$/.test(incoming)
      ? incoming
      : randomUUID();
    res.setHeader('x-correlation-id', correlationId);
    const started = Date.now();
    res.on('finish', () => {
      console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms correlationId=${correlationId}`);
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
  console.log(`API listening on port ${env.apiPort} (/api, docs: /api/docs)`);
}

bootstrap().then(() => {
  console.log('Bootstrap completed successfully');
}).catch((err) => {
  console.error('Bootstrap failed:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  process.exit(1);
});

process.on('exit', (code) => {
  console.error('Process exiting with code:', code);
});
