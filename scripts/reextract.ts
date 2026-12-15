import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { JOB, QUEUES } from '@sanadi/shared';
import { redisConnection } from '../apps/worker/src/redis-connection';

const DOCUMENT_ID = 'cmwzg3thn0043qn01vi5reqk2';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  const document = await prisma.document.findUniqueOrThrow({
    where: { id: DOCUMENT_ID },
    include: { versions: { where: { isCurrent: true }, take: 1 } },
  });
  const version = document.versions[0];
  if (!version) throw new Error('No current document version');
  const extension = path.extname(version.storageKey);
  const correlationId = randomUUID();
  await prisma.document.update({
    where: { id: DOCUMENT_ID },
    data: {
      status: 'EXTRACTING',
      errorMessage: null,
      extractionMetadata: {} as never,
    },
  });
  const queue = new Queue(QUEUES.EXTRACT, { connection: redisConnection() });
  const job = await queue.add(JOB.EXTRACT_DOCUMENT, {
    documentId: document.id,
    storageKey: version.storageKey,
    extension,
    correlationId,
    userId: document.ownerId,
  });
  console.log(JSON.stringify({ documentId: document.id, jobId: job.id, extension, correlationId }));
  await queue.close();
  await prisma.$disconnect();
}

void main();
