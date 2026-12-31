'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BookOpen, CheckCircle2, Image as ImageIcon, UploadCloud } from 'lucide-react';
import { ApiError, api, endpoints, getToken, type AiEstimateDto, type AiProviderDto, type DocumentDto, type TranslationTaskDto } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { defaultTranslationTargets, orderedTranslationLanguages } from '@sanadi/shared';
import { useToast } from './ToastProvider';

type Language = { code: string; nameAr: string; nameEn: string };
type Category = { slug: string; nameAr: string; nameEn: string };

const COPYRIGHT_OPTIONS = [
  'USER_OWNED', 'PERMISSION_GRANTED', 'CREATIVE_COMMONS',
  'PUBLIC_DOMAIN', 'COPYRIGHT_PROTECTED', 'UNKNOWN',
] as const;

const COPYRIGHT_LABELS: Record<string, { ar: string; en: string; fr: string }> = {
  USER_OWNED: { ar: 'ملكية المستخدم', en: 'User owned', fr: 'Propriété de l’utilisateur' },
  PERMISSION_GRANTED: { ar: 'بإذن من صاحب الحقوق', en: 'Permission granted', fr: 'Autorisation accordée' },
  CREATIVE_COMMONS: { ar: 'رخصة المشاع الإبداعي', en: 'Creative Commons', fr: 'Creative Commons' },
  PUBLIC_DOMAIN: { ar: 'الملك العام', en: 'Public domain', fr: 'Domaine public' },
  COPYRIGHT_PROTECTED: { ar: 'محمي بحقوق النشر', en: 'Copyright protected', fr: 'Protégé par le droit d’auteur' },
  UNKNOWN: { ar: 'غير محدد', en: 'Unknown', fr: 'Inconnu' },
};

const VISIBILITY_OPTIONS = ['PRIVATE', 'UNLISTED', 'PUBLIC'] as const;

/** Gemini is the configured free-tier path; never default to an unfunded provider by alphabetical order. */
function preferredProvider(providers: AiProviderDto[]): AiProviderDto | undefined {
  const enabled = providers.filter((provider) => provider.isEnabled);
  return enabled.find((provider) => provider.code === 'gemini' && !provider.simulated)
    ?? enabled.find((provider) => provider.isDefault && !provider.simulated)
    ?? enabled.find((provider) => provider.isFreeTier && !provider.simulated)
    ?? enabled.find((provider) => !provider.simulated);
}

function providerRank(provider: AiProviderDto): number {
  if (provider.simulated) return 4;
  if (provider.isDefault && provider.isFreeTier) return 0;
  if (provider.isFreeTier) return 1;
  if (provider.isDefault) return 2;
  return 3;
}

export function UploadView({ locale, languages, categories, providers }: { locale: Locale; languages: Language[]; categories: Category[]; providers: AiProviderDto[] }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: '', authorName: '', description: '', originalLanguageCode: 'en', categorySlug: '',
    keywords: '', publicationYear: '', copyrightStatus: 'USER_OWNED', visibility: 'PRIVATE',
    allowOnlineRead: true, allowDownloadOriginal: true, allowDownloadTranslations: false,
    allowAiTranslation: true, allowCommunityCorrections: true, allowPublicTmReuse: true, allowSharing: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [document, setDocument] = useState<DocumentDto | null>(null);
  const [targets, setTargets] = useState<string[]>(() => defaultTranslationTargets('en'));
  const [style, setStyle] = useState('academic');
  const [providerCode, setProviderCode] = useState(() => preferredProvider(providers)?.code ?? 'gemini');
  const [tasks, setTasks] = useState<TranslationTaskDto[]>([]);
  const [estimate, setEstimate] = useState<AiEstimateDto | null>(null);
  const [uploadDialog, setUploadDialog] = useState<{ documentId: string; title: string; status: string; finished: boolean } | null>(null);
  const notifiedReady = useRef<string | null>(null);
  const requestedTaskIds = useRef<string[]>([]);
  const openedReaderFor = useRef<string | null>(null);
  const router = useRouter();
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);
  const describeError = (err: unknown) => err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error');
  const availableProviders = providers
    .filter((provider) => provider.isEnabled)
    .sort((a, b) => providerRank(a) - providerRank(b) || a.displayName.localeCompare(b.displayName));
  const selectedProvider = providers.find((provider) => provider.code === providerCode);
  const targetOptions = orderedTranslationLanguages(languages);

  useEffect(() => {
    setTargets(defaultTranslationTargets(form.originalLanguageCode));
  }, [form.originalLanguageCode]);

  useEffect(() => {
    if (!cover) { setCoverPreview(null); return; }
    const url = URL.createObjectURL(cover);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [cover]);

  useEffect(() => {
    if (!document) return;
    const timer = setInterval(async () => {
      endpoints.tasks(document.id).then(setTasks).catch(() => undefined);
      const fresh = await endpoints.document(document.id).catch(() => null);
      if (fresh) {
        setDocument(fresh);
        setUploadDialog((current) => current && current.documentId === fresh.id
          ? { ...current, status: fresh.status, finished: fresh.status === 'READY' || fresh.status === 'FAILED' }
          : current);
        if ((fresh.status === 'READY' || fresh.status === 'FAILED') && notifiedReady.current !== fresh.id) {
          notifiedReady.current = fresh.id;
          notify(fresh.status === 'READY' ? tr('uploadCompleteTitle') : tr('uploadFailedTitle'), fresh.status === 'READY' ? 'success' : 'error');
        }
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [document?.id]);

  // Upload → request → read: after the freshly requested AI job completes,
  // continue directly into the two-column reader for that target language.
  useEffect(() => {
    if (!document || requestedTaskIds.current.length === 0 || tasks.length === 0) return;
    const relevant = tasks.filter((task) => requestedTaskIds.current.includes(task.id));
    if (!relevant.length) return;
    if (!relevant.length || relevant.some((task) => !['COMPLETED', 'FAILED'].includes(task.status))) return;
    const completed = relevant.find((task) => task.status === 'COMPLETED' && task.targetLanguage?.code);
    if (!completed || openedReaderFor.current === completed.id) return;
    openedReaderFor.current = completed.id;
    router.push(`/${locale}/documents/${document.id}/reader?language=${encodeURIComponent(completed.targetLanguage.code)}`);
  }, [document?.id, locale, router, tasks]);

  const estimateTargets = document ? targets.filter((code) => code !== document.originalLanguage.code) : [];
  const estimateKey = estimateTargets.join(',');
  useEffect(() => {
    if (!document || estimateTargets.length === 0) { setEstimate(null); return; }
    let cancelled = false;
    endpoints.aiEstimate(document.id, { targetLanguageCodes: estimateTargets, providerCode })
      .then((result) => { if (!cancelled) setEstimate(result); })
      .catch(() => { if (!cancelled) setEstimate(null); });
    return () => { cancelled = true; };
  }, [document?.id, estimateKey, providerCode]);

  const set = (key: string, value: unknown) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) {
      const text = locale === 'ar' ? 'اختر ملفًا أولًا' : 'Choose a file first';
      setError(text); notify(text, 'error'); return;
    }
    if (!getToken()) {
      setError(tr('loginRequired')); notify(tr('loginRequired'), 'error');
      return;
    }
    const allowedCoverTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (cover && (!allowedCoverTypes.includes(cover.type) || cover.size === 0 || cover.size > 5 * 1024 * 1024)) {
      setError(tr('coverInvalid')); notify(tr('coverInvalid'), 'error');
      return;
    }
    setBusy(true); setError('');
    const publicationYear = form.publicationYear ? Number(form.publicationYear) : undefined;
    if (publicationYear !== undefined && (!Number.isInteger(publicationYear) || publicationYear < 1 || publicationYear > 2100)) {
      const text = locale === 'ar' ? 'سنة النشر يجب أن تكون بين 1 و 2100' : 'Publication year must be between 1 and 2100';
      setError(text); notify(text, 'error');
      setBusy(false);
      return;
    }
    const metadata = {
      ...form,
      keywords: form.keywords.split(',').map((k) => k.trim()).filter(Boolean),
      publicationYear,
    };
    const body = new FormData();
    body.append('file', file);
    if (cover) body.append('cover', cover);
    body.append('metadata', JSON.stringify(metadata));
    try {
      const created = await api<DocumentDto>('/documents/upload', { method: 'POST', body });
      setTargets(defaultTranslationTargets(created.originalLanguage.code));
      setDocument(created);
      setUploadDialog({
        documentId: created.id,
        title: created.title,
        status: created.status,
        finished: created.status === 'READY' || created.status === 'FAILED',
      });
      const initial = await endpoints.tasks(created.id).catch(() => []);
      setTasks(initial);
      notify(tr('uploadStartedTitle'), 'success');
    } catch (err) {
      const text = describeError(err);
      setError(text); notify(text, 'error');
    } finally { setBusy(false); }
  };

  const requestTranslation = async () => {
    if (!document) return;
    setBusy(true); setError('');
    try {
      const created = await api<TranslationTaskDto[]>(`/documents/${document.id}/translate`, {
        method: 'POST',
        body: JSON.stringify({
          targetLanguageCodes: targets.filter((code) => code !== document.originalLanguage.code),
          providerCode,
          style,
          qualityLevel: 'standard',
          useTerminology: true,
          useTranslationMemory: true,
          idempotencyKey: `${document.id}-${Date.now()}`,
        }),
      });
      requestedTaskIds.current = created.map((task) => task.id);
      setTasks(created);
      notify(tr('translationRequestedFor').replace('{{language}}', targets.join(', ')), 'success');
    } catch (err) {
      const text = describeError(err);
      setError(text); notify(text, 'error');
    } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="mb-7 text-3xl font-bold text-navy-900">{tr('uploadTitle')}</h1>
      {error && <p className="mb-5 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div className="card p-6">
          <div
            className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-12 text-center transition hover:border-brand-500"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const dropped = e.dataTransfer.files[0]; if (dropped) setFile(dropped); }}
          >
            <UploadCloud className="mb-3 text-brand-500" size={32} />
            <p className="text-sm font-semibold">{tr('dropHere')}</p>
            <p className="mt-1 text-xs text-slate-500">DOCX · DOC · PDF · TEX · ZIP · MD · TXT · HTML</p>
            <input ref={fileRef} type="file" className="hidden" accept=".docx,.doc,.pdf,.tex,.zip,.md,.txt,.html" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          {file && <p className="mt-3 flex items-center gap-2 text-sm text-brand-600"><CheckCircle2 size={16} /> {file.name} ({(file.size / 1024).toFixed(0)} KB)</p>}

          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white">
                {coverPreview ? (
                  <img src={coverPreview} alt={tr('coverImage')} className="h-full w-full object-cover" />
                ) : (
                  <ImageIcon size={24} className="text-slate-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{tr('coverImage')}</p>
                <p className="mt-1 text-xs text-slate-500">{tr('coverHint')}</p>
                {cover && <p className="mt-1 truncate text-xs text-brand-600">{cover.name}</p>}
              </div>
              <button type="button" className="btn-secondary text-xs" onClick={() => coverRef.current?.click()}>{tr('chooseCover')}</button>
              {cover && (
                <button type="button" className="text-xs font-semibold text-red-600 hover:underline" onClick={() => setCover(null)}>{tr('removeCover')}</button>
              )}
              <input
                ref={coverRef}
                type="file"
                className="hidden"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setCover(e.target.files?.[0] ?? null)}
              />
            </div>
          </div>

          <div className="mt-6 space-y-4">
            <div><label className="label">{tr('sourceLanguage')}</label>
              <select className="input" value={form.originalLanguageCode} onChange={(e) => set('originalLanguageCode', e.target.value)}>
                {languages.map((l) => <option key={l.code} value={l.code}>{locale === 'ar' ? l.nameAr : l.nameEn}</option>)}
              </select>
            </div>
            <div><label className="label">{tr('category')}</label>
              <select className="input" value={form.categorySlug} onChange={(e) => set('categorySlug', e.target.value)}>
                <option value="">—</option>
                {categories.map((c) => <option key={c.slug} value={c.slug}>{locale === 'ar' ? c.nameAr : c.nameEn}</option>)}
              </select>
            </div>
            <div><label className="label">{tr('copyright')}</label>
              <select className="input" value={form.copyrightStatus} onChange={(e) => set('copyrightStatus', e.target.value)}>
                {COPYRIGHT_OPTIONS.map((value) => (
                  <option key={value} value={value}>{COPYRIGHT_LABELS[value][locale]}</option>
                ))}
              </select>
            </div>
            <div><label className="label">{tr('visibility')}</label>
              <select className="input" value={form.visibility} onChange={(e) => set('visibility', e.target.value)}>
                {VISIBILITY_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value === 'PRIVATE' ? tr('visibilityPrivate')
                      : value === 'UNLISTED' ? tr('visibilityUnlisted')
                        : tr('visibilityPublic')}
                  </option>
                ))}
              </select>
            </div>
            {[
              ['allowOnlineRead', tr('read')], ['allowDownloadOriginal', tr('originalFile')],
              ['allowDownloadTranslations', tr('translatedFile')], ['allowAiTranslation', tr('translate')],
              ['allowCommunityCorrections', tr('allowCorrections')], ['allowPublicTmReuse', tr('publicTm')],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={Boolean(form[key as keyof typeof form])} onChange={(e) => set(key, e.target.checked)} />
                {label}
              </label>
            ))}
          </div>
        </div>

        <div className="card p-6">
          <h2 className="mb-4 text-lg font-bold">{tr('metadata')}</h2>
          <div className="space-y-4">
            <div><label className="label">{tr('title')} *</label><input className="input" required value={form.title} onChange={(e) => set('title', e.target.value)} /></div>
            <div><label className="label">{tr('author')}</label><input className="input" value={form.authorName} onChange={(e) => set('authorName', e.target.value)} /></div>
            <div><label className="label">{tr('description')}</label><textarea className="input min-h-[100px]" value={form.description} onChange={(e) => set('description', e.target.value)} /></div>
            <div><label className="label">{tr('keywords')}</label><input className="input" placeholder="ai, research, physics" value={form.keywords} onChange={(e) => set('keywords', e.target.value)} /></div>
            <div><label className="label">{locale === 'ar' ? 'سنة النشر' : 'Publication year'}</label><input className="input" type="number" min={1} max={2100} placeholder="2026" value={form.publicationYear} onChange={(e) => set('publicationYear', e.target.value)} /></div>
          </div>
          <button type="submit" className="btn-primary mt-6 w-full" disabled={busy}>{busy ? tr('loading') : tr('upload')}</button>
        </div>
      </form>

      {document && (
        <div className="card mt-6 p-6">
          <h2 className="mb-4 text-lg font-bold">{tr('requestTranslation')}</h2>
          <p className="mb-4 text-sm text-slate-600">
            <Link className="font-semibold text-brand-600 hover:underline" href={`/${locale}/documents/${document.id}`}>{document.title}</Link>
            {' · '}{document.status}
          </p>
          {selectedProvider?.simulated && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">{tr('demoNotice')}</p>}
          {selectedProvider && !selectedProvider.simulated && !selectedProvider.isFreeTier && (
            <p className="mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              {locale === 'ar'
                ? 'هذا المزوّد يتطلب رصيدًا مدفوعًا. يُنصح بـ Gemini المجاني لضمان عمل الترجمة.'
                : 'This provider requires paid credits. Gemini free tier is recommended for reliable translation.'}
            </p>
          )}
          {estimate && (
            <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <div className="font-semibold text-slate-700">
                {tr('aiCostEstimate')}: {estimate.provider}/{estimate.model}
              </div>
              <div className="mt-1">
                {tr('estimatedTokens')}: {estimate.estimatedInputTokens.toLocaleString()} / {estimate.estimatedOutputTokens.toLocaleString()}
              </div>
              <div className="mt-1">
                {tr('estimatedCost')}: {estimate.pricingKnown && estimate.estimatedCostUsd !== null
                  ? `$${estimate.estimatedCostUsd.toFixed(4)}`
                  : tr('noPriceClaimed')}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">{tr('estimateNote')}</div>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-4">
            <div>
              <label className="label">{tr('targetLanguages')}</label>
              <select className="input h-[110px]" multiple value={targets} onChange={(e) => setTargets(Array.from(e.target.selectedOptions).map((o) => o.value))}>
                {targetOptions.map((l) => (
                  <option key={l.code} value={l.code} disabled={l.code === document.originalLanguage.code}>
                    {locale === 'ar' ? l.nameAr : l.nameEn}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                {locale === 'ar' ? 'العربية والإنجليزية متاحتان دائمًا كلغتين أساسيتين.' : 'Arabic and English are always available as the two base languages.'}
              </p>
            </div>
            <div><label className="label">{tr('aiProvider')}</label>
              <select className="input" value={providerCode} onChange={(e) => setProviderCode(e.target.value)}>
                {availableProviders.map((provider) => (
                  <option key={provider.code} value={provider.code}>
                    {provider.displayName}
                    {provider.isFreeTier ? (locale === 'ar' ? ' (مجاني)' : ' (free tier)') : ''}
                    {provider.simulated ? ' (demo)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div><label className="label">{tr('style')}</label>
              <select className="input" value={style} onChange={(e) => setStyle(e.target.value)}>
                {['academic', 'scientific', 'technical', 'literary', 'professional', 'general'].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div className="flex items-end"><button className="btn-primary w-full" onClick={requestTranslation} disabled={busy || targets.length === 0}>{tr('requestTranslation')}</button></div>
          </div>
          <div className="mt-6">
            <h3 className="mb-3 text-sm font-bold">{tr('jobs')}</h3>
            {tasks.length === 0 ? <p className="text-sm text-slate-500">{tr('emptyState')}</p> : (
              <div className="space-y-2">
                {tasks.map((task) => (
                  <div key={task.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                    <div className="flex items-center gap-3">
                      <span className="font-semibold">{task.targetLanguage.nameEn}</span>
                      <span className="chip">{task.status}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full bg-brand-500 transition-all" style={{ width: `${task.progress}%` }} />
                      </div>
                      <span className="text-xs text-slate-500">{task.processedBlocks}/{task.totalBlocks}</span>
                    </div>
                    {task.errorMessage && <p className="mt-2 break-words text-xs text-red-600">{task.errorMessage}</p>}
                    {task.status === 'COMPLETED' && task.targetLanguage?.code && (
                      <Link
                        className="btn-secondary mt-2 text-xs"
                        href={`/${locale}/documents/${document.id}/reader?language=${encodeURIComponent(task.targetLanguage.code)}`}
                      >
                        <BookOpen size={13} /> {tr('openTranslation')}
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {uploadDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-xl font-bold text-navy-900">
              {uploadDialog.finished ? tr('uploadCompleteTitle') : tr('uploadStartedTitle')}
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              {tr('uploadDialogBody')
                .replace('{{title}}', uploadDialog.title)
                .replace('{{status}}', uploadDialog.status === 'READY'
                  ? tr('uploadReady')
                  : uploadDialog.status === 'FAILED'
                    ? tr('error')
                    : tr('uploadExtracting'))}
            </p>
            {!uploadDialog.finished && (
              <p className="mt-2 text-xs text-slate-500">{tr('loading')}</p>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              {uploadDialog.finished && uploadDialog.status === 'READY' && (
                <Link className="btn-primary text-xs" href={`/${locale}/documents/${uploadDialog.documentId}`}>
                  {tr('viewDocument')}
                </Link>
              )}
              <button
                className="btn-secondary text-xs"
                onClick={() => setUploadDialog(null)}
              >
                {tr('close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
