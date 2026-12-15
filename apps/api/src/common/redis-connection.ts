import { env } from './env';

export function redisConnection() {
  const url = new URL(env.redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    // Detect half-open sockets after a host sleep or network change.
    keepAlive: 30_000,
    // Allow blocking commands to wait through transient disconnects instead of
    // failing the whole request.
    maxRetriesPerRequest: null,
    connectionTimeout: 10_000,
    maxRetries: 10,
    retryStrategy: (times: number) => Math.min(times * 100, 5000),
  };
}
