const PUBLIC_API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';
// Server components run inside the web container, where "localhost" is not the API container.
// Set API_SERVER_URL to the internal service URL; browsers continue using NEXT_PUBLIC_API_URL.
const SERVER_API_BASE = process.env.API_SERVER_URL ?? PUBLIC_API_BASE;

function apiBase(): string {
  return typeof window === 'undefined' ? SERVER_API_BASE : PUBLIC_API_BASE;
}

export interface ApiErrorShape {
  statusCode: number;
  message?: string;
  error?: unknown;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly details?: unknown) {
    super(message);
  }
}

export const AUTH_TOKEN_EVENT = 'sanadi-token-change';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem('sanadi-token');
}

export function setToken(token: string): void {
  window.localStorage.setItem('sanadi-token', token);
  window.dispatchEvent(new Event(AUTH_TOKEN_EVENT));
}

export function clearToken(): void {
  window.localStorage.removeItem('sanadi-token');
  window.dispatchEvent(new Event(AUTH_TOKEN_EVENT));
}

function shouldAttachToken(path: string): boolean {
  return !/^\/auth\/(?:login(?:\/2fa)?|register|forgot-password|reset-password)(?:\?|$)/.test(path);
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers as Record<string, string> | undefined),
    ...(token && shouldAttachToken(path) ? { Authorization: `Bearer ${token}` } : {}),
  };
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, { ...options, headers, cache: 'no-store' });
  } catch (error) {
    throw new ApiError(0, error instanceof Error ? `Network error: ${error.message}` : 'Network error: cannot reach the API');
  }
  const text = await response.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    const err = body as ApiErrorShape | undefined;
    const nested = err?.error as { message?: unknown } | string | undefined;
    const nestedMessage = typeof nested === 'object' && nested && typeof nested.message === 'string' ? nested.message : undefined;
    const message = (typeof err?.message === 'string' && err.message)
      || nestedMessage
      || (typeof nested === 'string' && nested)
      || `Request failed (${response.status})`;
    throw new ApiError(response.status, message, err?.error ?? err);
  }
  return body as T;
}

export const endpoints = {
  me: () => api<{ id: string; email: string; displayName: string; role: string; permissions?: string[] }>('/auth/me'),
  languages: () => api<{ id: string; code: string; nameAr: string; nameEn: string; direction: string; isTargetEnabled?: boolean; isActive?: boolean }[]>('/languages'),
  categories: () => api<{ id: string; slug: string; nameAr: string; nameEn: string }[]>('/categories'),
  library: (params: string, signal?: AbortSignal) => api<{ items: DocumentDto[]; total: number }>(
    `/library/search?${params}`,
    { signal },
  ),
  document: (id: string) => api<DocumentDto>(`/documents/${id}`),
  deleteDocument: (id: string) => api<{ deleted: boolean }>(`/documents/${id}`, { method: 'DELETE' }),
  blocks: (id: string, language?: string) => api<{ blocks: BlockDto[]; translations: TranslationDto[] }>(`/documents/${id}/blocks${language ? `?language=${language}` : ''}`),
  saveManualTranslations: (
    id: string,
    body: { targetLanguageCode: string; items: { sourceBlockId: string; text: string }[] },
  ) => api<{ saved: number; skipped: number; targetLanguageCode: string }>(
    `/documents/${id}/manual-translation`,
    { method: 'POST', body: JSON.stringify(body) },
  ),
  approveManualTranslation: (translationId: string) => api<{ id: string; status: 'APPROVED'; text: string }>(
    `/translations/${translationId}/manual-approval`,
    { method: 'POST' },
  ),
  approveAllManualTranslations: (id: string, body: {
    targetLanguageCode: string;
    items?: { sourceBlockId: string; text: string }[];
  }) => api<{
    approved: number; skipped: number; targetLanguageCode: string;
  }>(`/documents/${id}/manual-translation/approve-all`, { method: 'POST', body: JSON.stringify(body) }),
  requestManualTranslation: (id: string, body: { targetLanguageCode: string }) => api<{
    id: string; documentId: string; targetLanguageId: string; targetLanguageCode: string; status: string;
  }>(`/documents/${id}/manual-translation/request`, { method: 'POST', body: JSON.stringify(body) }),
  manualTranslationRequests: () => api<ManualTranslationRequestDto[]>('/manual-translation-requests'),
  myCorrection: (translationId: string) => api<CorrectionDto | null>(`/translations/${translationId}/corrections/mine`),
  corrections: (translationId: string) => api<CorrectionDto[]>(`/translations/${translationId}/corrections`),
  acceptCorrection: (correctionId: string) => api<{ id: string; translatedText: string }>(
    `/corrections/${correctionId}/accept`,
    { method: 'POST' },
  ),
  updateCorrection: (correctionId: string, body: { proposedText: string; reason?: string }) => api<CorrectionDto>(
    `/corrections/${correctionId}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  ),
  tasks: (id: string) => api<TranslationTaskDto[]>(`/documents/${id}/tasks`),
  downloads: (id: string) => api<DownloadsDto>(`/documents/${id}/downloads`),
  analytics: () => api<Record<string, unknown>>('/admin/analytics'),
  memory: () => api<{ total: number; approved: number; totalReuse: number }>('/translation-memory/dashboard'),
  creditBalance: () => api<CreditBalanceDto>('/me/credits'),
  creditEntries: (params: string) => api<{ items: CreditEntryDto[]; total: number }>(`/me/credits/entries?${params}`),
  creditRates: () => api<CreditRateDto[]>('/me/credits/rates'),
  aiProviders: () => api<AiProviderDto[]>('/ai/providers'),
  aiEstimate: (documentId: string, body: { targetLanguageCodes: string[]; providerCode?: string }) => api<AiEstimateDto>(
    '/ai/estimate',
    { method: 'POST', body: JSON.stringify({ documentId, ...body }) },
  ),
  aiUsage: (documentId?: string) => api<AiUsageDto>(`/ai/usage${documentId ? `?documentId=${encodeURIComponent(documentId)}` : ''}`),
  reviewVisual: (documentId: string, visualId: string, body: { decision: 'ACCEPTED' | 'REJECTED'; note?: string }) => api<VisualElementDto>(
    `/documents/${documentId}/visuals/${visualId}/review`,
    { method: 'POST', body: JSON.stringify(body) },
  ),
  visualUrl: (documentId: string, visualId: string) => api<{ url: string; filename: string }>(
    `/documents/${documentId}/visuals/${visualId}/url`,
  ),
  downloadStatus: (jobId: string) => api<{ state: string; progress: number; fileId?: string; error?: string }>(`/downloads/status/${encodeURIComponent(jobId)}`),
  latexSource: (id: string, language: string) => api<LatexSourceDto>(`/documents/${id}/latex/source?language=${encodeURIComponent(language)}`),
  compileLatex: (id: string, body: { source: string; languageCode: string }) => api<{ jobId: string }>(
    `/documents/${id}/latex/compile`,
    { method: 'POST', body: JSON.stringify(body) },
  ),
  latexCompileStatus: (jobId: string) => api<LatexCompileStatusDto>(`/latex/compile/status/${encodeURIComponent(jobId)}`),
  latexPreviewUrl: (fileId: string) => api<{ url: string; filename: string }>(`/latex/preview/${encodeURIComponent(fileId)}/url`),
  publication: (id: string) => api<PublicationDto>(`/publications/${id}`),
  publicationContent: (id: string, download = false) => api<{ url: string; filename: string; expiresInSeconds: number }>(
    `/publications/${id}/content${download ? '?download=1' : ''}`,
  ),
  documentPublications: (documentId: string) => api<PublicationManagerDto>(`/documents/${documentId}/publications`),
  publishEdition: (documentId: string, body: {
    languageCode: string; access: 'FREE' | 'PAID'; priceCents?: number; currency?: string; title?: string; summary?: string;
  }) => api<PublicationDto>(`/documents/${documentId}/publications`, { method: 'POST', body: JSON.stringify(body) }),
  updatePublication: (publicationId: string, body: {
    access?: 'FREE' | 'PAID'; priceCents?: number; currency?: string; title?: string; summary?: string;
  }) => api<PublicationDto>(`/publications/${publicationId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  replacePublicationFile: (publicationId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api<PublicationDto>(`/publications/${publicationId}/file`, { method: 'POST', body: form });
  },
  unpublishPublication: (publicationId: string) => api<PublicationDto>(
    `/publications/${publicationId}/unpublish`,
    { method: 'POST', body: '{}' },
  ),
  purchasePublication: (publicationId: string) => api<PublicationPurchaseDto>(
    `/publications/${publicationId}/purchase`,
    { method: 'POST', body: '{}' },
  ),
  myPurchases: () => api<PurchaseDto[]>('/me/purchases'),
  confirmPurchase: (purchaseId: string) => api<PurchaseDto>(
    `/purchases/${purchaseId}/confirm`,
    { method: 'POST', body: '{}' },
  ),
  cancelPurchase: (purchaseId: string) => api<PurchaseDto>(
    `/purchases/${purchaseId}/cancel`,
    { method: 'POST', body: '{}' },
  ),
  refundPurchase: (purchaseId: string) => api<PurchaseDto>(
    `/purchases/${purchaseId}/refund`,
    { method: 'POST', body: '{}' },
  ),
};

export interface AiProviderDto {
  code: string;
  displayName: string;
  isEnabled: boolean;
  simulated: boolean;
  configured: boolean;
  isDefault: boolean;
  isFreeTier: boolean;
}

export interface AiEstimateDto {
  provider: string;
  model: string;
  configured: boolean;
  isFreeTier: boolean;
  estimatedBlocks: number;
  chunks: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedCostUsd: number | null;
  pricingKnown: boolean;
  note: string;
}

export interface AiUsageDto {
  calls: number;
  failures: number;
  failureRate: number;
  avgDurationMs: number;
  avgQueueWaitMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  estimatedCostUsd: number;
  pricingKnown: boolean;
  byProvider: Array<{ provider: string; calls: number; failures: number; tokens: number; estimatedCostUsd: number }>;
  recent: Array<{
    id: string;
    correlationId: string | null;
    provider: string;
    model: string;
    status: string;
    durationMs: number;
    queueWaitMs: number | null;
    estimatedCostUsd: number;
    createdAt: string;
  }>;
}

export interface VisualElementDto {
  id: string;
  kind: string;
  status: string;
  ocrText?: string | null;
  reviewStatus?: string;
  reviewedSuggestion?: {
    status: string;
    summary: string;
    reviewedBy?: { name?: string; email?: string };
    reviewedAt?: string;
  } | null;
  coordinates?: {
    semantic?: { kind: string; summary: string; details: Record<string, unknown> } | null;
    aiSuggestion?: {
      kind: string;
      summary: string;
      details?: Record<string, unknown>;
      confidence?: number;
      provider: string;
      model: string;
      simulated: false;
      reviewRequired?: boolean;
      status: 'PENDING_REVIEW' | 'ACCEPTED' | 'REJECTED';
      reviewedBy?: { name?: string; email?: string };
      reviewedAt?: string;
    } | null;
    aiSuggestionWithheld?: boolean;
    regions?: unknown[];
  } | null;
}

export interface DocumentDto {
  id: string;
  title: string;
  subtitle?: string | null;
  authorName?: string | null;
  description?: string | null;
  status: string;
  visibility: string;
  ownerId?: string;
  owner?: { id: string; displayName: string };
  allowAiTranslation: boolean;
  canManage?: boolean;
  canTranslate?: boolean;
  /** Manual-translation requests that already exist for this document. */
  manualRequests?: { targetLanguageCode: string; status: string }[];
  originalFilename: string;
  /** Short-lived public URL for the uploaded cover, when one was provided. */
  coverUrl?: string | null;
  originalLanguage: { code: string; nameEn: string; nameAr: string; nameFr?: string };
  category?: { slug: string; nameEn: string; nameAr: string } | null;
  languages?: { language: { code: string; nameEn: string; nameAr: string; nameFr?: string }; isPublished: boolean }[];
  /** Published PDF editions visitors can open from the library or home page. */
  publications?: {
    id: string;
    languageId: string;
    isOriginal: boolean;
    access: 'FREE' | 'PAID';
    priceCents: number;
    currency: string;
    title: string;
    language?: { code: string; nameAr: string; nameEn: string; nameFr?: string };
  }[];
  visualElements?: VisualElementDto[];
  /** Approved paragraph shown side by side with its source in library cards. */
  preview?: {
    languageCode: string;
    originalText: string;
    translatedText: string;
  } | null;
  _count?: { downloadHistory: number; readingHistory: number; blocks: number };
  createdAt: string;
}
export interface BlockDto {
  id: string;
  stableUuid: string;
  type: string;
  orderIndex: number;
  text: string | null;
  parentId: string | null;
  path: string[];
  isTranslatable?: boolean;
  metadata?: Record<string, unknown>;
}
export interface TranslationDto {
  id: string;
  sourceBlockId: string;
  languageCode?: string;
  status: string;
  text: string | null;
  versionId: string | null;
  averageScore: number;
  translatorName?: string | null;
  credit?: string | null;
  provider?: string | null;
  model?: string | null;
  origin?: string | null;
}
export interface ManualTranslationRequestDto {
  id: string;
  documentId: string;
  title: string;
  originalLanguageCode: string;
  targetLanguageCode: string;
  requestedBy: string;
  createdAt: string;
  totalParagraphs: number;
  approvedParagraphs: number;
  pendingParagraphs: number;
  suggestionCount: number;
  canApprove: boolean;
  canSuggest: boolean;
  isOwner: boolean;
}

export interface CorrectionDto {
  id: string;
  translationId: string;
  proposedText: string;
  reason: string | null;
  state: 'PROPOSED' | 'ACCEPTED' | 'REJECTED';
  createdAt: string;
  updatedAt: string;
  proposedBy?: { displayName: string };
}
export interface TranslationTaskDto {
  id: string;
  status: string;
  progress: number;
  targetLanguage?: { code: string; nameEn: string };
  processedBlocks: number;
  totalBlocks: number;
  errorMessage?: string | null;
  provider?: { code: string; displayName: string } | null;
}
export interface DownloadsDto {
  original: { available: boolean; format?: string; filename: string };
  translations: { code: string; name: string; available: boolean; formats: string[] }[];
}

export interface PublicationPurchaseDto {
  id: string;
  status: string;
  amountCents: number;
  currency: string;
  paymentMethod?: string;
  createdAt: string;
  confirmedAt?: string | null;
  confirmedById?: string | null;
  publicationId?: string;
  buyerId?: string;
}

export interface PublicationDto {
  id: string;
  documentId: string;
  title: string;
  summary: string | null;
  isOriginal: boolean;
  access: 'FREE' | 'PAID';
  priceCents: number;
  currency: string;
  status: 'PROCESSING' | 'PUBLISHED' | 'FAILED' | 'UNPUBLISHED';
  publishedAt: string | null;
  salesCount: number;
  grossCents: number;
  errorMessage: string | null;
  language: {
    code: string;
    nameAr: string;
    nameEn: string;
    nameFr: string;
    direction: string;
  };
  document: {
    id: string;
    title: string;
    authorName: string | null;
    coverUrl: string | null;
  };
  canManage: boolean;
  hasAccess: boolean;
  contentReady: boolean;
  purchase: {
    id: string;
    status: string;
    amountCents: number;
    currency: string;
    createdAt: string;
    confirmedAt: string | null;
  } | null;
  /** Other published languages of the same document, for the edition switcher. */
  editions?: {
    id: string;
    languageCode: string;
    nameAr: string;
    nameEn: string;
    nameFr: string;
    isOriginal: boolean;
    access: 'FREE' | 'PAID';
    priceCents: number;
    currency: string;
  }[];
}

export interface PublicationEditionDto {
  languageCode: string;
  nameAr: string;
  nameEn: string;
  nameFr: string;
  direction: string;
  isOriginal: boolean;
  translatableCount: number;
  approvedCount: number;
  complete: boolean;
  publication: PublicationDto | null;
}

export interface PublicationSaleDto {
  id: string;
  publicationId: string;
  buyer: { id: string; displayName: string; email: string };
  amountCents: number;
  currency: string;
  status: string;
  paymentMethod: string;
  paymentReference: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

export interface PublicationManagerDto {
  publications: PublicationDto[];
  editions: PublicationEditionDto[];
  purchases: PublicationSaleDto[];
}

export interface PurchaseDto {
  id: string;
  status: string;
  amountCents: number;
  currency: string;
  paymentMethod: string;
  createdAt: string;
  confirmedAt: string | null;
  publication: {
    id: string;
    title: string;
    access: string;
    status: string;
    languageCode: string;
    languageNameAr: string;
    languageNameEn: string;
    languageNameFr: string;
    documentId: string;
    documentTitle: string;
  };
}

export type LatexSourceDto =
  | { mode: 'READY'; fileId: string; languageCode: string; source: string; origin?: 'ORIGINAL' | 'GENERATED' }
  | { mode: 'QUEUED'; jobId: string };

export interface LatexCompileStatusDto {
  state: string;
  progress: number;
  fileId?: string;
  error?: string;
  log?: string;
}

export interface CreditBalanceDto {
  outstandingUsd: number;
  settledUsd: number;
  earnedUsd: number;
  outstandingCount: number;
  settledCount: number;
}

export interface CreditEntryDto {
  id: string;
  sourceType: 'TRANSLATION_APPROVAL' | 'CORRECTION_ACCEPTED';
  sourceLanguageCode: string;
  targetLanguageCode: string;
  sourceWords: number;
  usdPerWords: number;
  wordBase: number;
  factor: number;
  amountUsd: number;
  rateSource: string;
  status: 'OUTSTANDING' | 'SETTLED';
  settlementNote: string | null;
  settledAt: string | null;
  createdAt: string;
  documentId: string | null;
  translationId: string | null;
}

export interface CreditRateDto {
  id: string;
  sourceLanguageId: string;
  targetLanguageId: string;
  usdPerWords: number;
  wordBase: number;
  correctionFactor: number;
  isActive: boolean;
  sourceLanguage: { code: string };
  targetLanguage: { code: string };
}

