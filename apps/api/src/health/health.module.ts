import { Module } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { QueueService } from '../common/queue.service';
import { StorageService } from '../common/storage.service';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({
  controllers: [HealthController],
  providers: [HealthService, PrismaService, QueueService, StorageService],
})
export class HealthModule {}
