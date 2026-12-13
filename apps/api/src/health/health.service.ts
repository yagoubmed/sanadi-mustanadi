import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { QueueService } from '../common/queue.service';
import { StorageService } from '../common/storage.service';

export type HealthState = 'up' | 'down';

export interface HealthResult {
  status: 'ok' | 'degraded';
  checks: {
    database: HealthState;
    redis: HealthState;
    storage: HealthState;
  };
  timestamp: string;
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly storage: StorageService,
  ) {}

  async check(): Promise<HealthResult> {
    const [database, redis, storage] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => 'up' as const).catch(() => 'down' as const),
      this.queue.ping().then((ok) => (ok ? 'up' as const : 'down' as const)).catch(() => 'down' as const),
      this.storage.isHealthy().then((ok) => (ok ? 'up' as const : 'down' as const)).catch(() => 'down' as const),
    ]);

    const status = database === 'up' && redis === 'up' && storage === 'up' ? 'ok' : 'degraded';
    return { status, checks: { database, redis, storage }, timestamp: new Date().toISOString() };
  }
}
