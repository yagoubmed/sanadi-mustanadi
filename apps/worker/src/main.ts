import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import { Logger } from './logger';
import { env } from './env';
import { redisConnection } from './redis-connection';
import { DEFAULT_JOB_OPTIONS, JOB, QUEUES } from '@sanadi/shared';
import { processExtraction } from './processors/extract.processor';
import { processTranslation } from './processors/translate.processor';
import { processExport } from './processors/export.processor';
import { processLatexCompile } from './processors/latex.processor';
import { getSharedOcrWorker, shutdownOcrWorker } from './documents/ocr';
import { assertProductionConfig } from '@sanadi/shared';

assertProductionConfig(process.env);
const connection = redisConnection();

const workers = [
  new Worker(QUEUES.EXTRACT, processExtraction, { connection, concurrency: 2 }),
  new Worker(QUEUES.TRANSLATE, processTranslation, { connection, concurrency: 2 }),
  new Worker(QUEUES.EXPORT, processExport, { connection, concurrency: 2 }),
  new Worker(QUEUES.LATEX, processLatexCompile, { connection, concurrency: 2 }),
];

function jobContext(job: { data?: unknown } | undefined): Record<string, unknown> {
  const data = (job?.data ?? {}) as Record<string, unknown>;
  return Object.fromEntries(['correlationId', 'taskId', 'documentId']
    .filter((key) => typeof data[key] === 'string')
    .map((key) => [key, data[key]]));
}

for (const worker of workers) {
  worker.on('error', (error) => Logger.error(`${worker.name} worker error`, error));
  worker.on('failed', (job, error) => Logger.error(`${worker.name} job ${job?.id} failed`, error, jobContext(job)));
  worker.on('completed', (job) => Logger.log(`${worker.name} job ${job.id} completed`, jobContext(job)));
}

Logger.log(`Workers ready: ${workers.map((w) => w.name).join(', ')}`);
Logger.log(`AI provider: ${env.aiProvider}${env.aiProvider === 'dev-mock' ? ' (simulated output - not real AI translation)' : ''}`);
// Initialize once at startup so a slow first OCR load cannot stall a BullMQ job lock.
void getSharedOcrWorker();

const prisma = new PrismaClient();
const extractionQueue = new Queue(QUEUES.EXTRACT, { connection });
const STUCK_EXTRACTION_MS = 10 * 60 * 1000;

/**
 * A document stays EXTRACTING until the extraction job reaches READY. If the
 * worker was offline (or a job was lost) the upload would otherwise hang
 * forever, so re-enqueue older EXTRACTING documents that have no live job.
 */
async function recoverStuckExtractions(): Promise<void> {
  try {
    const stuck = await prisma.document.findMany({
      where: { status: 'EXTRACTING', updatedAt: { lt: new Date(Date.now() - STUCK_EXTRACTION_MS) } },
      select: {
        id: true,
        ownerId: true,
        versions: { where: { isCurrent: true }, take: 1, select: { storageKey: true } },
      },
      take: 50,
    });
    if (stuck.length === 0) return;
    const live = await extractionQueue.getJobs(['waiting', 'active', 'delayed'], 0, 999);
    const liveDocumentIds = new Set(
      live.map((job) => (job.data as { documentId?: string }).documentId).filter((id): id is string => Boolean(id)),
    );
    for (const document of stuck) {
      const version = document.versions[0];
      if (!version || liveDocumentIds.has(document.id)) continue;
      const extension = version.storageKey.includes('.') ? `.${version.storageKey.split('.').pop()?.toLowerCase()}` : '';
      await extractionQueue.add(JOB.EXTRACT_DOCUMENT, {
        documentId: document.id,
        storageKey: version.storageKey,
        extension,
        correlationId: randomUUID(),
        userId: document.ownerId,
      }, DEFAULT_JOB_OPTIONS);
      Logger.log('Re-enqueued stuck extraction', { documentId: document.id });
    }
  } catch (error) {
    Logger.error('Stuck extraction recovery failed', error);
  }
}
void recoverStuckExtractions();
const recoveryTimer = setInterval(() => void recoverStuckExtractions(), STUCK_EXTRACTION_MS);

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(recoveryTimer);
  await Promise.all(workers.map((w) => w.close()));
  await extractionQueue.close();
  await prisma.$disconnect();
  await shutdownOcrWorker();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
