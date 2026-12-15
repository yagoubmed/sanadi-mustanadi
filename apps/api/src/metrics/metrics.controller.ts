import { Controller, Get } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';

export const httpRequestDuration = new Histogram({
  name: 'sanadi_http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

export const httpRequestsTotal = new Counter({
  name: 'sanadi_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
});

export const translationTasksTotal = new Counter({
  name: 'sanadi_translation_tasks_total',
  help: 'Total number of translation tasks',
  labelNames: ['status', 'provider', 'target_language'],
});

export const aiCallsTotal = new Counter({
  name: 'sanadi_ai_calls_total',
  help: 'Total number of AI provider calls',
  labelNames: ['provider', 'model', 'status'],
});

export const documentsUploadedTotal = new Counter({
  name: 'sanadi_documents_uploaded_total',
  help: 'Total number of documents uploaded',
});

@Controller('metrics')
export class MetricsController {
  constructor(private readonly registry: Registry) {
    registry.registerMetric(httpRequestDuration);
    registry.registerMetric(httpRequestsTotal);
    registry.registerMetric(translationTasksTotal);
    registry.registerMetric(aiCallsTotal);
    registry.registerMetric(documentsUploadedTotal);
  }

  @Get()
  async getMetrics() {
    return this.registry.metrics();
  }
}
