import { env } from './env';

export function redisConnection() {
  const url = new URL(env.redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    // BullMQ blocking commands must be allowed to wait indefinitely. Without
    // this, a transient Redis disconnect can leave the worker alive but no
    // longer consuming jobs, so uploads stay stuck in EXTRACTING.
    maxRetriesPerRequest: null,
    // Detect half-open sockets after a host sleep or network change; otherwise
    // the blocking connection can stay "connected" while jobs pile up.
    keepAlive: 30_000,
  };
}
