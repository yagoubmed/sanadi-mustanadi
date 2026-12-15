import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';

let sdk: NodeSDK | undefined;

export function initTelemetry(): void {
  if (process.env.ENABLE_TELEMETRY !== 'true') return;

  const exporter = new OTLPTraceExporter({
    url: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || 'http://localhost:4318/v1/traces',
  });

  sdk = new NodeSDK({
    traceExporter: exporter,
    instrumentations: [getNodeAutoInstrumentations()],
    serviceName: 'sanadi-api',
  });

  sdk.start();
  process.on('SIGTERM', () => {
    sdk?.shutdown();
  });
}

export function shutdownTelemetry(): void {
  sdk?.shutdown();
}
