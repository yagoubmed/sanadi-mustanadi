import * as fs from 'node:fs';
import * as path from 'node:path';

function loadEnvFile(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '..', '..', '.env'),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

loadEnvFile();

// `docker run --env-file` keeps surrounding quotes as part of the value, while
// Docker Compose strips them. Normalize the process environment so a quoted
// value such as S3_BUCKET="sanadi" (or a quoted secret) works either way.
function normalizeEnvValue(value: string): string {
  const trimmed = value.trim();
  const quoted = /^(['"])([\s\S]*)\1$/.exec(trimmed);
  return quoted ? quoted[2] ?? trimmed : trimmed;
}

for (const [key, value] of Object.entries(process.env)) {
  if (typeof value === 'string') process.env[key] = normalizeEnvValue(value);
}

export const env = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgresql://sanadi:sanadi@localhost:5432/sanadi?schema=public',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  s3Endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  s3PublicEndpoint: process.env.S3_PUBLIC_ENDPOINT ?? process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  s3AccessKey: process.env.S3_ACCESS_KEY ?? 'sanadi',
  s3SecretKey: process.env.S3_SECRET_KEY ?? 'sanadi12345',
  s3Bucket: process.env.S3_BUCKET ?? 'sanadi',
  s3Region: process.env.S3_REGION ?? 'us-east-1',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  apiPort: Number(process.env.API_PORT ?? 4000),
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  // WEB_ORIGINS accepts a comma-separated allowlist. WEB_ORIGIN remains supported
  // for a single origin. Local development accepts both localhost and 127.0.0.1
  // so logging in works regardless of which loopback hostname the browser uses.
  webOrigins: (process.env.WEB_ORIGINS ?? process.env.WEB_ORIGIN ?? 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .concat((process.env.WEB_ORIGINS ?? process.env.WEB_ORIGIN ?? '').includes('http://localhost:3000')
      && !(process.env.WEB_ORIGINS ?? process.env.WEB_ORIGIN ?? '').includes('http://127.0.0.1:3000')
      ? ['http://127.0.0.1:3000']
      : []),
  downloadTtl: Number(process.env.DOWNLOAD_URL_TTL_SECONDS ?? 900),
  passwordResetTtlMinutes: Number(process.env.PASSWORD_RESET_TTL_MINUTES ?? 30),
  smtpHost: process.env.SMTP_HOST ?? '',
  smtpPort: Number(process.env.SMTP_PORT ?? 587),
  smtpSecure: (process.env.SMTP_SECURE ?? 'false').toLowerCase() === 'true',
  smtpUser: process.env.SMTP_USER ?? '',
  smtpPass: process.env.SMTP_PASS ?? process.env.SMTP_PASSWORD ?? '',
  smtpFrom: process.env.SMTP_FROM
    ?? (process.env.SMTP_FROM_EMAIL
      ? `${process.env.SMTP_FROM_NAME ?? 'SANADI MUSTANADI'} <${process.env.SMTP_FROM_EMAIL}>`
      : 'SANADI MUSTANADI <no-reply@sanadi.local>'),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 100) * 1024 * 1024,
  storageRoot: path.resolve(process.cwd(), process.env.STORAGE_ROOT ?? './storage'),
};
