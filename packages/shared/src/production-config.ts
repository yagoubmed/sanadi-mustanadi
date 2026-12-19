type Environment = Record<string, string | undefined>;

const REQUIRED_PRODUCTION_VALUES = [
  'DATABASE_URL',
  'REDIS_URL',
  'JWT_SECRET',
] as const;

export function productionConfigErrors(environment: Environment): string[] {
  if (environment.NODE_ENV !== 'production') return [];

  const errors = REQUIRED_PRODUCTION_VALUES
    .filter((key) => !environment[key]?.trim())
    .map((key) => `${key} must be explicitly configured`);

  const jwtSecret = environment.JWT_SECRET?.trim() ?? '';
  if (jwtSecret && (
    jwtSecret.length < 32
    || /change(?:[-_ ]?me|[-_ ]?this)|example|placeholder|dev[-_]?only/i.test(jwtSecret)
  )) {
    errors.push('JWT_SECRET must be a non-placeholder value of at least 32 characters');
  }

  const databaseUrl = parseUrl(environment.DATABASE_URL);
  let databasePassword = '';
  if (databaseUrl) {
    try {
      databasePassword = decodeURIComponent(databaseUrl.password);
    } catch {
      errors.push('DATABASE_URL password must be URL-encoded correctly');
    }
  }
  if (environment.DATABASE_URL && (
    !databaseUrl
    || !['postgres:', 'postgresql:'].includes(databaseUrl.protocol)
    || !databaseUrl.hostname
    || !databaseUrl.username
    || !databasePassword
    || databasePassword.length < 16
    || /sanadi|password|change|replace|example|placeholder|dev[-_]?only/i.test(databasePassword)
  )) {
    errors.push('DATABASE_URL must be a PostgreSQL URL with a non-default password of at least 16 characters');
  }

  const redisUrl = parseUrl(environment.REDIS_URL);
  if (environment.REDIS_URL && (!redisUrl || !['redis:', 'rediss:'].includes(redisUrl.protocol) || !redisUrl.hostname)) {
    errors.push('REDIS_URL must be a valid redis:// or rediss:// URL');
  }

  errors.push(...productionS3ConfigErrors(environment));
  return errors;
}

export function productionS3ConfigErrors(environment: Environment): string[] {
  if (environment.NODE_ENV !== 'production') return [];
  const required = [
    'S3_ENDPOINT',
    'S3_PUBLIC_ENDPOINT',
    'S3_ACCESS_KEY',
    'S3_SECRET_KEY',
    'S3_BUCKET',
    'S3_REGION',
  ] as const;
  const errors = required
    .filter((key) => !environment[key]?.trim())
    .map((key) => `${key} must be explicitly configured`);

  for (const key of ['S3_ENDPOINT', 'S3_PUBLIC_ENDPOINT'] as const) {
    const url = parseUrl(environment[key]);
    if (environment[key] && (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname)) {
      errors.push(`${key} must be a valid HTTP(S) URL`);
    }
  }

  const accessKey = environment.S3_ACCESS_KEY?.trim() ?? '';
  if (accessKey && (accessKey.length < 8 || accessKey.toLowerCase() === 'sanadi')) {
    errors.push('S3_ACCESS_KEY must not use the development default');
  }

  const secretKey = environment.S3_SECRET_KEY?.trim() ?? '';
  if (secretKey && (
    secretKey.length < 16
    || ['sanadi12345', 'minioadmin', 'password'].includes(secretKey.toLowerCase())
  )) {
    errors.push('S3_SECRET_KEY must not use a weak or development default');
  }

  return errors;
}

export function assertProductionS3Config(environment: Environment): void {
  const errors = productionS3ConfigErrors(environment);
  if (errors.length) throw new Error(`Invalid production S3 configuration: ${errors.join('; ')}`);
}

export function assertProductionConfig(environment: Environment): void {
  const errors = productionConfigErrors(environment);
  if (errors.length) throw new Error(`Invalid production configuration: ${errors.join('; ')}`);
}

function parseUrl(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}
