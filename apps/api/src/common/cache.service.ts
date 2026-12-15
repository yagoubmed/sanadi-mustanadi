import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { createClient, RedisClientType } from 'redis';
import { env } from './env';

@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private client: RedisClientType | null = null;

  async onModuleInit(): Promise<void> {
    try {
      this.client = createClient({ url: env.redisUrl });
      this.client.on('error', (err) => this.logger.error('Redis cache error', err.stack));
      await this.client.connect();
      this.logger.log('Redis cache connected');
    } catch (err) {
      // Cache is optional; if Redis is unavailable, operations degrade gracefully to DB.
      this.logger.warn('Redis cache unavailable, continuing without cache', err instanceof Error ? err.stack : String(err));
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit();
      this.client = null;
    }
  }

  isAvailable(): boolean {
    return this.client?.isOpen ?? false;
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.isAvailable()) return null;
    const raw = await this.client!.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return raw as unknown as T;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    if (!this.isAvailable()) return;
    const serialized = JSON.stringify(value);
    if (ttlSeconds) {
      await this.client!.setEx(key, ttlSeconds, serialized);
    } else {
      await this.client!.set(key, serialized);
    }
  }

  async del(key: string): Promise<void> {
    if (!this.isAvailable()) return;
    await this.client!.del(key);
  }

  async delPattern(pattern: string): Promise<void> {
    if (!this.isAvailable()) return;
    const keys = await this.client!.keys(pattern);
    if (keys.length > 0) {
      await this.client!.del(keys);
    }
  }
}
