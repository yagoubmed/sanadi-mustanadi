import { describe, expect, it } from 'vitest';
import { productionConfigErrors, productionS3ConfigErrors } from './production-config';

const safeProductionEnvironment = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app:0123456789abcdef@postgres:5432/sanadi',
  REDIS_URL: 'rediss://cache.example.test:6380',
  S3_ENDPOINT: 'https://storage.example.test',
  S3_PUBLIC_ENDPOINT: 'https://downloads.example.test',
  S3_ACCESS_KEY: 'sanadi-production-access',
  S3_SECRET_KEY: '0123456789abcdef0123456789abcdef',
  S3_BUCKET: 'sanadi-production',
  S3_REGION: 'us-east-1',
  JWT_SECRET: '0123456789abcdef0123456789abcdef',
};

describe('production configuration', () => {
  it('accepts explicit non-default production settings', () => {
    expect(productionConfigErrors(safeProductionEnvironment)).toEqual([]);
  });

  it('does not impose production requirements on development', () => {
    expect(productionConfigErrors({ NODE_ENV: 'development' })).toEqual([]);
    expect(productionS3ConfigErrors({ NODE_ENV: 'development' })).toEqual([]);
  });

  it('rejects missing values and known development credentials', () => {
    const errors = productionConfigErrors({
      ...safeProductionEnvironment,
      DATABASE_URL: 'postgresql://sanadi:sanadi@localhost:5432/sanadi',
      REDIS_URL: 'invalid',
      S3_ACCESS_KEY: 'sanadi',
      S3_SECRET_KEY: 'sanadi12345',
      JWT_SECRET: 'change-this-to-a-long-random-secret-in-production',
      S3_PUBLIC_ENDPOINT: '',
    });

    expect(errors).toEqual(expect.arrayContaining([
      'S3_PUBLIC_ENDPOINT must be explicitly configured',
      'JWT_SECRET must be a non-placeholder value of at least 32 characters',
      'DATABASE_URL must be a PostgreSQL URL with a non-default password of at least 16 characters',
      'REDIS_URL must be a valid redis:// or rediss:// URL',
      'S3_ACCESS_KEY must not use the development default',
      'S3_SECRET_KEY must not use a weak or development default',
    ]));
  });

  it('validates storage credentials for standalone production backup jobs', () => {
    expect(productionS3ConfigErrors(safeProductionEnvironment)).toEqual([]);
    expect(productionS3ConfigErrors({
      NODE_ENV: 'production',
      S3_ENDPOINT: 'file:///storage',
      S3_PUBLIC_ENDPOINT: 'https://downloads.example.test',
      S3_ACCESS_KEY: 'sanadi',
      S3_SECRET_KEY: 'sanadi12345',
      S3_BUCKET: 'bucket',
      S3_REGION: 'us-east-1',
    })).toEqual(expect.arrayContaining([
      'S3_ENDPOINT must be a valid HTTP(S) URL',
      'S3_ACCESS_KEY must not use the development default',
      'S3_SECRET_KEY must not use a weak or development default',
    ]));
  });
});
