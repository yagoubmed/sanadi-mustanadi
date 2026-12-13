import { Module } from '@nestjs/common';
import { MemoryController } from './memory.controller';
import { MemoryService } from './memory.service';
import { PrismaService } from '../common/prisma.service';

@Module({
  controllers: [MemoryController],
  providers: [MemoryService, PrismaService],
})
export class MemoryModule {}
