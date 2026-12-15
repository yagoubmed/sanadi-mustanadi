import { describe, expect, it, vi } from 'vitest';
import { HealthService } from './health.service';

function harness(databaseOk: boolean, redisOk: boolean, storageOk: boolean) {
  const prisma = {
    $queryRaw: vi.fn().mockImplementation(() => databaseOk ? Promise.resolve([{ ok: 1 }]) : Promise.reject(new Error('db down'))),
  } as never;
  const queue = { ping: vi.fn().mockResolvedValue(redisOk) } as never;
  const storage = { isHealthy: vi.fn().mockResolvedValue(storageOk) } as never;
  return new HealthService(prisma, queue, storage);
}

describe('health service', () => {
  it('reports ok when every dependency is reachable', async () => {
    const result = await harness(true, true, true).check();
    expect(result.status).toBe('ok');
    expect(result.checks).toEqual({ database: 'up', redis: 'up', storage: 'up' });
  });

  it('reports degraded without throwing when a dependency fails', async () => {
    const result = await harness(true, false, true).check();
    expect(result.status).toBe('degraded');
    expect(result.checks.redis).toBe('down');
  });
});
