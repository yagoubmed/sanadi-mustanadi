import { beforeEach, describe, expect, it, vi } from 'vitest';

const queueMocks = vi.hoisted(() => ({
  add: vi.fn().mockResolvedValue({ id: 'job-1' }),
}));

vi.mock('bullmq', () => ({
  Queue: class {
    add(...args: unknown[]) {
      return queueMocks.add(...args);
    }
  },
}));

import { QueueService } from './queue.service';

describe('queue retry policy', () => {
  beforeEach(() => queueMocks.add.mockClear());

  it('retries failed jobs exponentially and retains a bounded dead-letter history', async () => {
    const service = new QueueService();

    await expect(service.enqueue('exports', 'export', {}, 'doc:language'))
      .resolves.toBe('job-1');
    expect(queueMocks.add).toHaveBeenCalledWith('export', {}, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: 300,
      removeOnFail: 500,
      jobId: 'doc-language',
    });
  });
});
