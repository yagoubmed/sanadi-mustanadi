import { z } from 'zod';

export const INTERFACE_LANGUAGES = ['ar', 'en', 'fr'] as const;
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number];

export const SUPPORTED_UPLOAD_MIME: Record<string, string> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'application/pdf': 'pdf',
  'application/x-tex': 'tex',
  'application/zip': 'zip',
  'text/markdown': 'md',
  'text/plain': 'txt',
  'text/html': 'html',
};

export const ACCEPTED_EXTENSIONS = ['.docx', '.doc', '.pdf', '.tex', '.zip', '.md', '.txt', '.html'] as const;

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** Upper bound for LaTeX source submitted to the compiler from the workspace panel. */
export const MAX_LATEX_SOURCE_BYTES = 1024 * 1024;

/**
 * Cached exports embed the renderer version in their storage key. Bumping it
 * makes the API ignore older files and request a fresh render.
 * render-v4 embeds source figures in PDF exports (render-v3 dropped all images).
 * render-v5 translates PDF sources directly onto their original pages so figures,
 * frames, margins and heading positions are preserved.
 * render-v6 renders those pages one at a time (no Chromium timeout on long books)
 * and aligns translated paragraphs to every source line via token-stream matching.
 * render-v7 keeps translated Word downloads of PDF sources in fixed page layout
 * instead of rebuilding them from extracted blocks.
 */
export const EXPORT_RENDERER_VERSION = 'render-v7';
/** TeX exports became ZIP bundles (main.tex + images/) in render-v4. */
export const LATEX_RENDERER_VERSION = 'render-v4';

export function exportRendererVersion(format: string): string {
  return format === 'tex' ? LATEX_RENDERER_VERSION : EXPORT_RENDERER_VERSION;
}
/**
 * An original edition is converted from the exact file the owner uploaded,
 * not rebuilt from extracted blocks. Bumping this invalidates older snapshots.
 */
export const ORIGINAL_PDF_CONVERSION_VERSION = 'libreoffice-v1';
/**
 * Translated editions are produced by patching the owner's Word file with the
 * approved translations and converting that patched copy with LibreOffice.
 */
export const TRANSLATED_PDF_CONVERSION_VERSION = 'libreoffice-translation-v2';

export const TRANSLATION_STYLES = ['academic', 'scientific', 'technical', 'literary', 'professional', 'general'] as const;
export const TRANSLATION_QUALITY = ['draft', 'standard', 'high'] as const;

/** Arabic and English are the two base translation languages and are always offered. */
export const BASE_LANGUAGE_CODES = ['ar', 'en'] as const;

export function defaultTranslationTargets(sourceLanguageCode?: string | null): string[] {
  return BASE_LANGUAGE_CODES.filter((code) => code !== sourceLanguageCode);
}

export function orderedTranslationLanguages<T extends { code: string }>(languages: T[]): T[] {
  const rank = (code: string) => code === 'ar' ? 0 : code === 'en' ? 1 : 2;
  return [...languages].sort((a, b) => rank(a.code) - rank(b.code) || a.code.localeCompare(b.code));
}

export interface TranslationAttribution {
  translatorName?: string | null;
  translatorEmail?: string | null;
  provider?: string | null;
  model?: string | null;
  origin?: string | null;
  basedOnTranslatorName?: string | null;
}

/** Human-readable credit persisted with a translation version and reused in readers/exports. */
export function buildTranslationCredit(input: TranslationAttribution, locale: InterfaceLanguage = 'en'): string {
  const labels = {
    ar: { credit: 'ترجمة', basedOn: 'عن ترجمة' },
    en: { credit: 'Translated by', basedOn: 'based on' },
    fr: { credit: 'Traduit par', basedOn: 'd’après' },
  }[locale];
  const translator = input.translatorName?.trim()
    || input.translatorEmail?.trim()
    || (input.provider && input.provider !== 'HUMAN' ? input.provider : '')
    || 'SANADI';
  const machine = input.origin !== 'HUMAN' && input.provider && input.provider !== 'HUMAN'
    ? ` · ${input.provider}${input.model ? `/${input.model}` : ''}`
    : '';
  const basedOn = input.basedOnTranslatorName
    ? ` · ${labels.basedOn} ${input.basedOnTranslatorName}`
    : '';
  return `${labels.credit}: ${translator}${machine}${basedOn}`;
}

export const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(10).max(128),
  displayName: z.string().min(2).max(120),
  interfaceLang: z.enum(INTERFACE_LANGUAGES).default('ar'),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(300),
  password: z.string().min(10).max(128),
});

export const metadataSchema = z.object({
  title: z.string().min(1).max(400),
  subtitle: z.string().max(400).optional(),
  authorName: z.string().max(200).optional(),
  description: z.string().max(5000).optional(),
  originalLanguageCode: z.string().min(2).max(10),
  categorySlug: z.string().max(80).optional(),
  keywords: z.array(z.string().max(80)).max(40).default([]),
  publicationYear: z.number().int().min(1).max(2100).optional(),
  copyrightStatus: z.enum(['PUBLIC_DOMAIN', 'CREATIVE_COMMONS', 'COPYRIGHT_PROTECTED', 'USER_OWNED', 'PERMISSION_GRANTED', 'UNKNOWN']),
  copyrightLicenseId: z.string().optional(),
  visibility: z.enum(['PUBLIC', 'PRIVATE', 'UNLISTED']).default('PRIVATE'),
  allowOnlineRead: z.boolean().default(true),
  allowDownloadOriginal: z.boolean().default(false),
  allowDownloadTranslations: z.boolean().default(true),
  allowAiTranslation: z.boolean().default(true),
  allowCommunityCorrections: z.boolean().default(true),
  allowPublicTmReuse: z.boolean().default(false),
  allowSharing: z.boolean().default(false),
});

export const translateRequestSchema = z.object({
  targetLanguageCodes: z.array(z.string().min(2).max(10)).min(1).max(12),
  providerCode: z.string().optional(),
  style: z.enum(TRANSLATION_STYLES).default('academic'),
  qualityLevel: z.enum(TRANSLATION_QUALITY).default('standard'),
  useTerminology: z.boolean().default(true),
  useTranslationMemory: z.boolean().default(true),
  blockIds: z.array(z.string()).max(500).optional(),
  idempotencyKey: z.string().min(8).max(120).optional(),
});

/** A human translator fills paragraphs/headings in the manual translation workspace. */
export const manualTranslationSchema = z.object({
  targetLanguageCode: z.string().min(2).max(10),
  items: z.array(z.object({
    sourceBlockId: z.string().min(1),
    text: z.string().max(50000),
  })).min(1).max(5000),
});

export type ManualTranslationInput = z.infer<typeof manualTranslationSchema>;

/** "Accept all" in the manual workspace: save the editor drafts, then approve every filled paragraph. */
export const manualTranslationApproveAllSchema = z.object({
  targetLanguageCode: z.string().min(2).max(10),
  items: manualTranslationSchema.shape.items.optional(),
});

export type ManualTranslationApproveAllInput = z.infer<typeof manualTranslationApproveAllSchema>;

/** A document owner opens a manual translation workflow for one target language. */
export const manualTranslationRequestSchema = z.object({
  targetLanguageCode: z.string().min(2).max(10),
});

export type ManualTranslationRequestInput = z.infer<typeof manualTranslationRequestSchema>;

/**
 * Publishing creates a visitor-facing PDF for one edition (the original
 * language or a fully approved translation). Paid editions carry a price in
 * minor units; payment confirmation stays manual.
 */
export const publicationCreateSchema = z.object({
  languageCode: z.string().min(2).max(10),
  access: z.enum(['FREE', 'PAID']).default('FREE'),
  priceCents: z.coerce.number().int().min(0).max(100_000_000).optional(),
  currency: z.string().trim().length(3).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  summary: z.string().trim().max(4000).optional(),
});

export type PublicationCreateInput = z.infer<typeof publicationCreateSchema>;

export const publicationUpdateSchema = z.object({
  access: z.enum(['FREE', 'PAID']).optional(),
  priceCents: z.coerce.number().int().min(0).max(100_000_000).optional(),
  currency: z.string().trim().length(3).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  summary: z.string().trim().max(4000).optional(),
});

export type PublicationUpdateInput = z.infer<typeof publicationUpdateSchema>;

/** A reviewer accepts or rejects an AI visual suggestion; edits stay attributed. */
export const visualReviewSchema = z.object({
  decision: z.enum(['ACCEPTED', 'REJECTED']),
  note: z.string().max(2000).optional(),
  editedSummary: z.string().min(1).max(300).optional(),
  editedDetails: z.record(z.string(), z.unknown()).optional(),
});

export const aiEstimateSchema = z.object({
  documentId: z.string().min(1),
  targetLanguageCodes: z.array(z.string().min(2).max(10)).min(1).max(12),
  providerCode: z.string().optional(),
});

/** Heuristic token estimate only; real usage is recorded by the worker after each call. */
export function estimateTextTokens(text: string): number {
  if (!text.trim()) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export const reviewSchema = z.object({
  accuracy: z.number().int().min(1).max(5),
  grammar: z.number().int().min(1).max(5),
  readability: z.number().int().min(1).max(5),
  terminology: z.number().int().min(1).max(5),
  contextPreservation: z.number().int().min(1).max(5),
  completeness: z.number().int().min(1).max(5),
  comment: z.string().max(4000).optional(),
});

export const correctionSchema = z.object({
  proposedText: z.string().min(1).max(20000),
  reason: z.string().max(2000).optional(),
});

export const reportSchema = z.object({
  severity: z.enum(['MINOR', 'MAJOR', 'CRITICAL']),
  reason: z.string().min(5).max(2000),
});

export const latexCompileSchema = z.object({
  source: z.string().min(20).max(MAX_LATEX_SOURCE_BYTES)
    .refine((value) => value.includes('\\documentclass'), 'LaTeX source must contain \\documentclass')
    .refine((value) => value.includes('\\begin{document}') && value.includes('\\end{document}'), 'LaTeX source must contain a document environment'),
  languageCode: z.string().min(2).max(10),
});
export type LatexCompileData = z.infer<typeof latexCompileSchema>;

export const searchSchema = z.object({
  q: z.string().max(200).optional(),
  category: z.string().max(80).optional(),
  originalLanguage: z.string().max(10).optional(),
  translatedLanguage: z.string().max(10).optional(),
  sort: z.enum(['recent', 'rating', 'downloads', 'readers', 'translated']).default('recent'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const QUEUES = {
  EXTRACT: 'document-extraction',
  TRANSLATE: 'document-translation',
  EXPORT: 'document-export',
  LATEX: 'document-latex',
} as const;

export const JOB = {
  EXTRACT_DOCUMENT: 'extract-document',
  TRANSLATE_BLOCKS: 'translate-blocks',
  EXPORT_FILE: 'export-file',
  COMPILE_LATEX: 'compile-latex',
} as const;

export const PERMISSIONS = {
  DOCUMENT_UPLOAD: 'document:upload',
  DOCUMENT_READ_OWN: 'document:read:own',
  DOCUMENT_READ_ANY: 'document:read:any',
  DOCUMENT_MANAGE_ANY: 'document:manage:any',
  TRANSLATION_REQUEST: 'translation:request',
  TRANSLATION_REVIEW: 'translation:review',
  TRANSLATION_CORRECT: 'translation:correct',
  TRANSLATION_APPROVE: 'translation:approve',
  DOWNLOAD_ORIGINAL: 'download:original',
  DOWNLOAD_TRANSLATION: 'download:translation',
  TM_SEARCH: 'tm:search',
  ADMIN_ACCESS: 'admin:access',
  COPYRIGHT_MANAGE: 'copyright:manage',
} as const;

export const SIMULATED_PROVIDER_CODE = 'dev-mock';
export const SIMULATED_MODEL_CODE = 'mock-v1';

const SIMULATED_TRANSLATION_MARKERS = [
  '[DEMO PLACEHOLDER - NOT REAL TRANSLATION]',
  '[TEXTE DE DÉMONSTRATION - TRADUCTION NON RÉELLE]',
  '[TEXTO DE DEMOSTRACIÓN - TRADUCCIÓN NO REAL]',
  '[DEMO-TEXT - KEINE ECHTE ÜBERSETZUNG]',
  '[نص تجريبي غير مترجم — وضع التطوير]',
  '[DEV MOCK ->',
];

/** Detects clearly simulated output so it can never be published as reusable translation memory. */
export function isSimulatedTranslation(input: {
  provider?: string | null;
  model?: string | null;
  translatedText?: string | null;
}): boolean {
  if (input.provider === SIMULATED_PROVIDER_CODE || input.model === SIMULATED_MODEL_CODE) return true;
  const text = input.translatedText ?? '';
  return SIMULATED_TRANSLATION_MARKERS.some((marker) => text.includes(marker));
}

export function normalizeText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function textHash(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

export const EMBEDDING_DIMENSIONS = 1536;
export type EmbeddingProvider = 'openai' | 'local-hash-v1';

function hash32(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function addFeature(vector: number[], feature: string, weight: number): void {
  const hash = hash32(feature);
  const index = hash % EMBEDDING_DIMENSIONS;
  const sign = (hash & 1) === 0 ? 1 : -1;
  vector[index] = (vector[index] ?? 0) + sign * weight;
}

/** Deterministic offline embedding. It is a lexical vector, not a neural semantic model. */
export function localEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const normalized = normalizeText(text);
  if (!normalized) return vector;
  addFeature(vector, normalized, 2);
  for (const token of normalized.split(/\s+/).filter(Boolean)) {
    addFeature(vector, token, 1);
    for (let index = 0; index + 3 <= token.length; index += 1) {
      addFeature(vector, token.slice(index, index + 3), 0.35);
    }
  }
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / magnitude);
}

type EmbeddingAvailability = 'unknown' | 'available' | 'unavailable';

let openAiEmbeddingAvailability: EmbeddingAvailability = 'unknown';
let openAiEmbeddingProbe: Promise<boolean> | undefined;

function disableOpenAiEmbeddings(): void {
  openAiEmbeddingAvailability = 'unavailable';
}

/**
 * Probe the OpenAI embedding API once per process. A configured but unfunded or
 * otherwise unusable key must not make every translation block pay a network
 * round trip before falling back to the local lexical vector.
 */
async function openAiEmbeddingsUsable(key: string, model: string): Promise<boolean> {
  if (openAiEmbeddingAvailability === 'available') return true;
  if (openAiEmbeddingAvailability === 'unavailable') return false;
  if (!openAiEmbeddingProbe) {
    openAiEmbeddingProbe = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch('https://api.openai.com/v1/embeddings', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, input: 'sanadi-embedding-probe' }),
          signal: controller.signal,
        });
        if (!response.ok) {
          disableOpenAiEmbeddings();
          return false;
        }
        const payload = await response.json() as { data?: Array<{ embedding?: number[] }> };
        const ok = payload.data?.[0]?.embedding?.length === EMBEDDING_DIMENSIONS;
        openAiEmbeddingAvailability = ok ? 'available' : 'unavailable';
        return ok;
      } catch {
        disableOpenAiEmbeddings();
        return false;
      } finally {
        clearTimeout(timeout);
      }
    })();
  }
  return openAiEmbeddingProbe;
}

/**
 * Server-side only. Uses the OpenAI embedding API when a backend key is configured
 * and usable, otherwise falls back to the clearly identified deterministic local
 * vector. Failures are cached for the process lifetime so a large translation job
 * does not make one failed HTTP call per source block.
 */
export async function embedText(text: string): Promise<{ vector: number[]; provider: EmbeddingProvider }> {
  const key = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small';
  if (key && await openAiEmbeddingsUsable(key, model)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: text.slice(0, 8000) }),
        signal: controller.signal,
      });
      if (response.ok) {
        const payload = await response.json() as { data?: Array<{ embedding?: number[] }> };
        const vector = payload.data?.[0]?.embedding;
        if (vector?.length === EMBEDDING_DIMENSIONS) return { vector, provider: 'openai' };
      } else {
        disableOpenAiEmbeddings();
      }
    } catch {
      disableOpenAiEmbeddings();
      // Fall through to the offline vector; never send a key to the browser.
    } finally {
      clearTimeout(timeout);
    }
  }
  return { vector: localEmbedding(text), provider: 'local-hash-v1' };
}

export function vectorLiteral(vector: number[]): string {
  return `[${vector.map((value) => Number(value.toFixed(6))).join(',')}]`;
}
