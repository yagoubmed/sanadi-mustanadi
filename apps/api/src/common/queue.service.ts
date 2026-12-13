import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { redisConnection } from './redis-connection';

const connection = redisConnection();

@Injectable()
export class QueueService {
  private readonly queues = new Map<string, Queue>();

  queue(name: string): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection });
      this.queues.set(name, queue);
    }
    return queue;
  }

  async ping(): Promise<boolean> {
    // BullMQ's IRedisClient is not a raw Redis command client (runCommand is
    // reserved for Lua scripts), so exercise a real Redis-backed queue read.
    await this.queue('health').getJobCounts();
    return true;
  }

  async enqueue(name: string, jobName: string, data: Record<string, unknown>, idempotencyKey?: string): Promise<string> {
    // BullMQ custom job IDs cannot contain ':' (it is its internal separator).
    const safeJobId = idempotencyKey?.replace(/[^a-zA-Z0-9_-]/g, '-');
    const job = await this.queue(name).add(jobName, data, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: 300,
      removeOnFail: 500,
      ...(safeJobId ? { jobId: safeJobId } : {}),
    });
    return String(job.id);
  }
}
