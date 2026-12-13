import { GoogleGenerativeAI } from '@google/generative-ai';
import type { VisualAnalysis } from '../documents/ocr';
import type { TokenUsage } from './provider';
import { env } from '../env';
import { Logger } from '../logger';

/**
 * Optional AI-assisted visual review. This NEVER replaces the local OCR
 * heuristic: every result is stored as a labeled suggestion that requires
 * human review, and extraction succeeds without it.
 */
export interface VisionSuggestion {
  kind: VisualAnalysis['kind'];
  summary: string;
  details: VisualAnalysis['details'];
  confidence: number;
  provider: 'gemini';
  model: string;
  simulated: false;
  reviewRequired: true;
  status: 'PENDING_REVIEW';
  /** Usage is for metrics only and is never persisted as authoritative visual content. */
  usage?: TokenUsage;
}

export interface VisionInput {
  image: Buffer;
  mimeType: string;
  ocrText: string;
  heuristic: VisualAnalysis | null;
  documentId?: string;
  correlationId?: string;
}

export interface VisionConfig {
  enabled: boolean;
  provider: string;
  model: string;
  fallbackModels: string[];
  apiKey: string;
  maxImageBytes: number;
}

export interface VisionClient {
  getGenerativeModel(
    config: { model: string; generationConfig?: Record<string, unknown> },
    requestOptions?: { timeout?: number },
  ): {
    generateContent(parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>): Promise<{
      response: {
        text(): string;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
      };
    }>;
  };
}

export interface VisionAnalyzer {
  readonly code: string;
  readonly model: string;
  analyze(input: VisionInput): Promise<VisionSuggestion | null>;
}

export function visionConfigFromEnv(): VisionConfig {
  // Docker --env-file keeps literal quotes; the local .env loader strips them.
  const unquote = (value: string): string => value.trim().replace(/^['"]|['"]$/g, '');
  return {
    enabled: env.visionAnalysisEnabled,
    provider: unquote(env.visionProvider),
    model: unquote(env.visionModel),
    fallbackModels: env.geminiFallbackModels,
    apiKey: env.geminiKey,
    maxImageBytes: env.visionMaxImageBytes,
  };
}

function clip(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toStringArray(value: unknown, limit: number, itemLength = 120): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    .map((item) => clip(item, itemLength))
    .slice(0, limit);
  return items.length ? items : undefined;
}

function toNumber(value: unknown, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(max, Math.round(value)))
    : undefined;
}

/** Parse a possibly fenced JSON object; returns null for prose or malformed output. */
export function parseVisionResponse(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** Normalize untrusted model output into a bounded, explicitly reviewable suggestion. */
function visionUsage(metadata: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } | undefined): TokenUsage | undefined {
  if (!metadata) return undefined;
  const inputTokens = Math.max(0, metadata.promptTokenCount ?? 0);
  const outputTokens = Math.max(0, metadata.candidatesTokenCount ?? 0);
  if (!inputTokens && !outputTokens && !metadata.totalTokenCount) return undefined;
  return { inputTokens, outputTokens, totalTokens: metadata.totalTokenCount ?? inputTokens + outputTokens };
}

export function normalizeVisionSuggestion(
  payload: Record<string, unknown>,
  provider: 'gemini',
  model: string,
  usage?: TokenUsage,
): VisionSuggestion | null {
  const summary = typeof payload.summary === 'string' ? clip(payload.summary, 300) : '';
  if (!summary) return null;
  const allowedKinds: VisualAnalysis['kind'][] = ['TABLE', 'CHART', 'DIAGRAM', 'PAGE', 'IMAGE'];
  const kind = allowedKinds.includes(payload.kind as VisualAnalysis['kind'])
    ? payload.kind as VisualAnalysis['kind']
    : 'IMAGE';
  const rawDetails = isRecord(payload.details) ? payload.details : {};
  const details: VisualAnalysis['details'] = {};

  if (typeof rawDetails.title === 'string' && rawDetails.title.trim()) details.title = clip(rawDetails.title, 160);
  const rows = toNumber(rawDetails.rows, 200);
  const columns = toNumber(rawDetails.columns, 200);
  if (rows !== undefined) details.rows = rows;
  if (columns !== undefined) details.columns = columns;
  const connectors = toNumber(rawDetails.connectors, 500);
  if (connectors !== undefined) details.connectors = connectors;
  if (Array.isArray(rawDetails.cells)) {
    details.cells = rawDetails.cells
      .filter((row): row is unknown[] => Array.isArray(row))
      .slice(0, 20)
      .map((row) => toStringArray(row, 10) ?? [])
      .filter((row) => row.length > 0);
    if (!details.cells.length) delete details.cells;
  }
  for (const key of ['xAxisLabels', 'yAxisLabels', 'series', 'legend', 'nodes'] as const) {
    const items = toStringArray(rawDetails[key], 20);
    if (items) details[key] = items;
  }

  return {
    kind,
    summary,
    details,
    confidence: toNumber(payload.confidence, 100) ?? 50,
    provider,
    model,
    simulated: false,
    reviewRequired: true,
    status: 'PENDING_REVIEW',
    ...(usage ? { usage } : {}),
  };
}

export function buildVisionPrompt(input: VisionInput): string {
  const heuristic = input.heuristic
    ? `${input.heuristic.kind}: ${input.heuristic.summary}`
    : 'no local reconstruction (plain text or OCR unavailable)';
  return [
    'You are assisting a digital library with academic document digitization.',
    'Inspect the image and propose a structural description. Do not invent text you cannot see.',
    'Your output is a SUGGESTION that a human reviewer must verify, not an authoritative transcription.',
    `OCR text:\n${clip(input.ocrText, 4000) || '(none)'}`,
    `Local heuristic (may be wrong): ${heuristic}`,
    'Reply with ONLY one JSON object using exactly these keys:',
    '{"kind":"TABLE|CHART|DIAGRAM|PAGE|IMAGE","summary":"one short sentence","details":{"title":"","rows":0,"columns":0,"cells":[[""]],"xAxisLabels":[],"yAxisLabels":[],"series":[],"legend":[],"nodes":[],"connectors":0},"confidence":0}',
    'confidence must be an integer from 0 to 100. Omit detail keys that do not apply.',
  ].join('\n\n');
}

class GeminiVisualAnalyzer implements VisionAnalyzer {
  readonly code = 'gemini';
  readonly model: string;
  private readonly client: VisionClient;

  constructor(private readonly config: VisionConfig, client?: VisionClient) {
    this.model = config.model;
    this.client = client ?? (new GoogleGenerativeAI(config.apiKey) as unknown as VisionClient);
  }

  async analyze(input: VisionInput): Promise<VisionSuggestion | null> {
    const logContext = { documentId: input.documentId, correlationId: input.correlationId };
    if (input.image.length > this.config.maxImageBytes) {
      Logger.error('AI visual review skipped: image exceeds VISION_MAX_IMAGE_BYTES; local heuristic kept', undefined, logContext);
      return null;
    }
    const models = [this.config.model, ...this.config.fallbackModels]
      .filter((model, index, all) => model.trim() && all.indexOf(model) === index);
    let lastError: unknown;
    for (const model of models) {
      try {
        const generativeModel = this.client.getGenerativeModel({
          model,
          generationConfig: { temperature: 0, maxOutputTokens: 1024 },
        }, { timeout: 90_000 });
        const response = await generativeModel.generateContent([
          { text: buildVisionPrompt(input) },
          { inlineData: { mimeType: input.mimeType, data: input.image.toString('base64') } },
        ]);
        const payload = parseVisionResponse(response.response.text());
        const usage = visionUsage(response.response.usageMetadata);
        const suggestion = payload ? normalizeVisionSuggestion(payload, 'gemini', model, usage) : null;
        if (suggestion) return suggestion;
        lastError = new Error(`Unparseable visual review response from ${model}`);
      } catch (error) {
        lastError = error;
      }
    }
    Logger.error('AI visual review failed; keeping local heuristic only', lastError ?? 'no configured model', logContext);
    return null;
  }
}

/** Returns null when opt-in is off, unconfigured, or the provider is not real Gemini. */
export function createVisionAnalyzer(config: VisionConfig = visionConfigFromEnv(), client?: VisionClient): VisionAnalyzer | null {
  if (!config.enabled) {
    Logger.log('AI visual review disabled (VISION_ANALYSIS_ENABLED); local OCR heuristic only');
    return null;
  }
  if (config.provider !== 'gemini' || !config.apiKey) {
    Logger.error(`AI visual review skipped: provider=${config.provider} needs a real GEMINI_API_KEY; no simulated fallback`);
    return null;
  }
  Logger.log(`AI visual review enabled: gemini/${config.model}; all results require human review`);
  return new GeminiVisualAnalyzer(config, client);
}
