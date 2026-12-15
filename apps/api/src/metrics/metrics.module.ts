import { Module } from '@nestjs/common';
import { Registry } from 'prom-client';
import { MetricsController } from './metrics.controller';

@Module({
  controllers: [MetricsController],
  providers: [
    {
      provide: Registry,
      useValue: new Registry(),
    },
  ],
  exports: [Registry],
})
export class MetricsModule {}
