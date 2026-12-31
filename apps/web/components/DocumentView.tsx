'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BookOpen, Download, PenLine, Star } from 'lucide-react';
import { orderedTranslationLanguages } from '@sanadi/shared';
import { api, endpoints, getToken, type DocumentDto, type DownloadsDto, type TranslationDto, type TranslationTaskDto } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { useToast } from './ToastProvider';
import { PublicationManager } from './PublicationManager';

type LanguageOption = { code: string; nameAr: string; nameEn: string; isTargetEnabled?: boolean };

const HEADING_TYPES = new Set(['DOCUMENT_TITLE', 'CHAPTER', 'HEADING', 'SUBHEADING']);

export function DocumentView({ locale, id }: { locale: Locale; id: string }) {
  const [doc, setDoc] = useState<DocumentDto | null>(null);
  const [translations, setTranslations] = useState<TranslationDto[]>([]);
  const [downloads, setDownloads] = useState<DownloadsDto | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [languages, setLanguages] = useState<LanguageOption[]>([]);
  const [tasks, setTasks] = useState<TranslationTaskDto[]>([]);
  const [translationTask, setTranslationTask] = useState<TranslationTaskDto | null>(null);
  const [requestLanguageCode, setRequestLanguageCode] = useState('ar');
  const [manualLanguageCode, setManualLanguageCode] = useState('ar');
  const [translationError, setTranslationError] = useState('');
  const [manualRequestError, setManualRequestError] = useState('');
  const [translationBusy, setTranslationBusy] = useState(false);
  const [manualRequestBusy, setManualRequestBusy] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const notify = useToast();
  const router = useRouter();
  const requestedLanguage = useRef<string | null>(null);
  const openedReaderFor = useRef<string | null>(null);
  const readingRecorded = useRef<string | null>(null);
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  const load = () => {
    Promise.all([
      endpoints.document(id),
      endpoints.blocks(id),
      endpoints.downloads(id),
      endpoints.tasks(id).catch(() => [] as TranslationTaskDto[]),
      endpoints.languages().catch(() => [] as LanguageOption[]),
    ]).then(([d, b, dl, taskList, languageList]) => {
      setDoc(d);
      setTranslations(b.translations);
      setDownloads(dl);
      setTasks(taskList);
      setLanguages(languageList);
      const options = orderedTranslationLanguages(languageList.filter(
        (language) => language.isTargetEnabled !== false && language.code !== d.originalLanguage.code,
      ));
      const preferred = options.some((language) => language.code === requestLanguageCode)
        ? requestLanguageCode
        : options[0]?.code ?? 'ar';
      setRequestLanguageCode(preferred);
      setManualLanguageCode((current) => options.some((language) => language.code === current)
        ? current
        : options[0]?.code ?? 'ar');
    })
      .catch((err) => setError(err instanceof Error ? err.message : tr('error')));
  };
  useEffect(load, [id]);

  // Record a reading event once per document view (powers dashboard "Reading history").
  useEffect(() => {
    if (!id || readingRecorded.current === id) return;
    readingRecorded.current = id;
    api(`/documents/${id}/reading`, { method: 'POST', body: JSON.stringify({}) }).catch(() => undefined);
  }, [id]);

  // Load bookmark state for the current user.
  useEffect(() => {
    if (!getToken() || !id) return;
    api<Array<{ documentId?: string; document?: { id?: string } }>>('/me/bookmarks')
      .then((items) => setBookmarked(items.some((item) => item.documentId === id || item.document?.id === id)))
      .catch(() => undefined);
  }, [id]);

  const toggleBookmark = async () => {
    if (!getToken()) { notify(tr('loginRequired'), 'error'); return; }
    setBookmarkBusy(true);
    try {
      const result = await api<{ bookmarked: boolean; bookmarkCount?: number; ownDocument?: boolean }>(`/documents/${id}/bookmark`, { method: 'POST' });
      setBookmarked(result.bookmarked);
      if (typeof result.bookmarkCount === 'number') {
        setDoc((current) => current ? { ...current, bookmarkCount: result.bookmarkCount } : current);
      } else {
        setDoc((current) => current ? { ...current, bookmarkCount: Math.max(0, (current.bookmarkCount ?? 0) + (result.bookmarked ? 1 : -1)) } : current);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : tr('error'), 'error');
    } finally {
      setBookmarkBusy(false);
    }
  };

  useEffect(() => {
    setTranslationTask(tasks.find((task) => task.targetLanguage?.code === requestLanguageCode) ?? null);
  }, [tasks, requestLanguageCode]);

  useEffect(() => {
    if (!translationTask || ['COMPLETED', 'FAILED'].includes(translationTask.status)) return;
    const timer = setInterval(async () => {
      const freshTasks = await endpoints.tasks(id).catch(() => [] as TranslationTaskDto[]);
      setTasks(freshTasks);
    }, 2000);
    return () => clearInterval(timer);
  }, [id, translationTask?.id, translationTask?.status]);

  useEffect(() => {
    if (translationTask?.status === 'COMPLETED') load();
  }, [translationTask?.id, translationTask?.status]);

  // Once a freshly requested AI translation finishes, take the user straight
  // to the two-column paragraph reader instead of leaving them on the form.
  useEffect(() => {
    const code = requestedLanguage.current;
    if (
      code && translationTask?.targetLanguage?.code === code
      && translationTask.status === 'COMPLETED' && openedReaderFor.current !== translationTask.id
    ) {
      openedReaderFor.current = translationTask.id;
      router.push(`/${locale}/documents/${id}/reader?language=${encodeURIComponent(code)}`);
    }
  }, [id, locale, router, translationTask?.id, translationTask?.status, translationTask?.targetLanguage?.code]);

  const requestTranslation = async () => {
    if (!getToken()) {
      setTranslationError(tr('loginRequired'));
      return;
    }
    if (!requestLanguageCode) {
      setTranslationError(tr('chooseTargetLanguage'));
      return;
    }
    setTranslationBusy(true);
    setTranslationError('');
    requestedLanguage.current = requestLanguageCode;
    try {
      const created = await api<TranslationTaskDto[]>(`/documents/${id}/translate`, {
        method: 'POST',
        body: JSON.stringify({
          targetLanguageCodes: [requestLanguageCode],
          providerCode: 'gemini',
          style: 'academic',
          qualityLevel: 'standard',
          useTerminology: true,
          useTranslationMemory: true,
          idempotencyKey: `${id}-${requestLanguageCode}-${Date.now()}`,
        }),
      });
      setTasks((previous) => [...created, ...previous.filter(
        (task) => !created.some((fresh) => fresh.id === task.id),
      )]);
      const selected = languages.find((language) => language.code === requestLanguageCode);
      const label = locale === 'ar' ? selected?.nameAr ?? requestLanguageCode : selected?.nameEn ?? requestLanguageCode;
      const text = tr('translationRequestedFor').replace('{{language}}', label);
      setMessage(text);
      notify(text, 'success');
    } catch (err) {
      const text = err instanceof Error ? err.message : tr('error');
      setTranslationError(text);
      notify(text, 'error');
    } finally {
      setTranslationBusy(false);
    }
  };

  const requestManualTranslation = async () => {
    if (!getToken()) {
      setManualRequestError(tr('loginRequired'));
      return;
    }
    if (!manualLanguageCode) {
      setManualRequestError(tr('chooseTargetLanguage'));
      return;
    }
    setManualRequestBusy(true);
    setManualRequestError('');
    try {
      await endpoints.requestManualTranslation(id, { targetLanguageCode: manualLanguageCode });
      setMessage(tr('manualTranslationRequested'));
      notify(tr('manualTranslationRequested'), 'success');
    } catch (err) {
      const text = err instanceof Error ? err.message : tr('error');
      setManualRequestError(text);
      notify(text, 'error');
    } finally {
      setManualRequestBusy(false);
    }
  };

  const download = async (kind: 'ORIGINAL' | 'TRANSLATION' | 'BILINGUAL', language?: string, format?: string) => {
    setMessage('');
    try {
      const result = await api<{ mode: string; jobId?: string; fileId?: string }>(`/documents/${id}/download`, {
        method: 'POST', body: JSON.stringify({ kind, language, format }),
      });
      if (result.mode === 'READY' && result.fileId) {
        const url = await api<{ url: string }>(`/downloads/${result.fileId}/url`);
        window.location.href = url.url;
        return;
      }
      setMessage(locale === 'ar' ? 'جارٍ تجهيز الملف...' : 'Preparing file...');
      const jobId = result.jobId;
      if (jobId) {
        const startedAt = Date.now();
        const fail = (text: string) => {
          setMessage('');
          setError(text);
          notify(text, 'error');
        };
        const timer = setInterval(async () => {
          const status = await api<{ state: string; fileId?: string; error?: string }>(`/downloads/status/${encodeURIComponent(jobId)}`).catch(() => null);
          if (!status) {
            if (Date.now() - startedAt > 5 * 60 * 1000) {
              clearInterval(timer);
              fail(locale === 'ar' ? 'تعذّر تتبّع تجهيز الملف. حاول مرة أخرى.' : 'Could not track file preparation. Please try again.');
            }
            return;
          }
          if (status.state === 'completed' && status.fileId) {
            clearInterval(timer);
            setMessage('');
            try {
              const url = await api<{ url: string }>(`/downloads/${status.fileId}/url`);
              window.location.href = url.url;
            } catch (err) {
              fail(err instanceof Error ? err.message : tr('error'));
            }
            return;
          }
          if (status.state === 'failed') {
            clearInterval(timer);
            fail(status.error || (locale === 'ar' ? 'تعذّر تجهيز الملف.' : 'File preparation failed.'));
            return;
          }
          if (Date.now() - startedAt > 5 * 60 * 1000) {
            clearInterval(timer);
            fail(locale === 'ar' ? 'استغرق تجهيز الملف وقتًا طويلًا. حاول مرة أخرى.' : 'File preparation took too long. Please try again.');
          }
        }, 1500);
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    }
  };

  const approve = async (translationId: string) => {
    try {
      await api(`/translations/${translationId}/approve`, { method: 'POST', body: JSON.stringify({}) });
      const text = locale === 'ar' ? 'تم تقييم الاعتماد' : 'Approval evaluated';
      setMessage(text);
      notify(text, 'success');
      load();
    } catch (err) { const text = err instanceof Error ? err.message : tr('error'); setError(text); notify(text, 'error'); }
  };

  if (error) return <div className="mx-auto max-w-5xl px-4 py-10"><p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</p></div>;
  if (!doc) return <div className="mx-auto max-w-5xl px-4 py-10 text-sm text-slate-500">{tr('loading')}</div>;

  const translatedLanguages = doc.languages?.filter((l) => l.isPublished).map((l) => l.language) ?? [];
  const publishedLanguageCodes = new Set(translatedLanguages.map((language) => language.code));
  const targetOptions = orderedTranslationLanguages(languages.filter(
    (language) => language.isTargetEnabled !== false && language.code !== doc.originalLanguage.code,
  ));
  const languageLabel = (code?: string | null) => {
    const found = languages.find((language) => language.code === code);
    return locale === 'ar' ? found?.nameAr ?? code ?? '—' : found?.nameEn ?? code ?? '—';
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <div className="mb-6 flex flex-wrap gap-3 text-sm">
        <Link className="text-brand-600 hover:underline" href={`/${locale}/library`}>← {tr('library')}</Link>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div>
          <div className="card p-7">
            <span className="chip">{doc.category ? (locale === 'ar' ? doc.category.nameAr : doc.category.nameEn) : tr('documents')}</span>
            <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
              <h1 className="text-3xl font-bold text-navy-900">{doc.title}</h1>
              <button
                type="button"
                className={"btn-secondary !px-3 !py-2 " + (bookmarked ? "!border-gold-300 !bg-gold-50 !text-gold-700" : "")}
                onClick={toggleBookmark}
                disabled={bookmarkBusy}
                aria-pressed={bookmarked}
                title={tr('bookmarks')}
              >
                <Star size={16} className={bookmarked ? 'fill-current' : ''} /> {tr('bookmarks')}
                {typeof doc.bookmarkCount === 'number' ? <span className="text-xs font-semibold">({doc.bookmarkCount})</span> : null}
              </button>
            </div>
            {doc.subtitle && <p className="mt-1 text-lg text-slate-500">{doc.subtitle}</p>}
            <p className="mt-3 text-sm text-slate-500">{tr('author')}: {doc.authorName || '—'}</p>
            <p className="mt-1 text-sm text-slate-500">{tr('sourceLanguage')}: {locale === 'ar' ? doc.originalLanguage.nameAr : doc.originalLanguage.nameEn}</p>
            <p className="mt-5 leading-7 text-slate-700">{doc.description || '—'}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              {translatedLanguages.map((l) => (
                <Link key={l.code} href={`/${locale}/documents/${id}/reader?language=${l.code}`} className="btn-secondary text-xs">
                  <BookOpen size={14} /> {locale === 'ar' ? l.nameAr : l.nameEn}
                </Link>
              ))}
              <Link href={`/${locale}/documents/${id}/reader`} className="btn-primary text-xs"><BookOpen size={14} /> {tr('original')}</Link>
              {doc.status === 'READY' && doc.canTranslate && targetOptions.length > 0 && (
                <Link href={`/${locale}/documents/${id}/translate`} className="btn-secondary text-xs">
                  <PenLine size={14} /> {tr('manualTranslation')}
                </Link>
              )}
            </div>
          </div>

          {doc.canManage && doc.status === 'READY' && (
            <PublicationManager locale={locale} documentId={id} onChanged={load} />
          )}

          {doc.canManage && doc.status === 'READY' && targetOptions.length > 0 && (
            <div className="card mt-6 p-7">
              <h2 className="mb-2 text-lg font-bold">{tr('requestManualTranslation')}</h2>
              <p className="mb-3 text-sm text-slate-600">{tr('manualTranslationRequestHint')}</p>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[180px] flex-1">
                  <label className="label">{tr('chooseTargetLanguage')}</label>
                  <select className="input" value={manualLanguageCode} onChange={(event) => setManualLanguageCode(event.target.value)}>
                    {targetOptions.map((language) => (
                      <option key={language.code} value={language.code}>
                        {locale === 'ar' ? language.nameAr : language.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
                <button className="btn-primary text-xs" onClick={requestManualTranslation} disabled={manualRequestBusy}>
                  {manualRequestBusy ? tr('loading') : tr('requestManualTranslation')}
                </button>
                <Link className="btn-secondary text-xs" href={`/${locale}/manual-translation`}>
                  {tr('manualTranslationQueue')}
                </Link>
              </div>
              {manualRequestError && <p className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-700">{manualRequestError}</p>}
            </div>
          )}

          {doc.allowAiTranslation && doc.status === 'READY' && targetOptions.length > 0 && (
            <div className="card mt-6 p-7">
              <h2 className="mb-3 text-lg font-bold">{tr('requestTranslation')}</h2>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[180px] flex-1">
                  <label className="label">{tr('chooseTargetLanguage')}</label>
                  <select className="input" value={requestLanguageCode} onChange={(event) => setRequestLanguageCode(event.target.value)}>
                    {targetOptions.map((language) => (
                      <option key={language.code} value={language.code}>
                        {locale === 'ar' ? language.nameAr : language.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
                <button className="btn-primary text-xs" onClick={requestTranslation} disabled={translationBusy}>
                  {translationBusy ? tr('loading') : `${tr('translateTo')} ${languageLabel(requestLanguageCode)}`}
                </button>
              </div>
              {translationError && <p className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-700">{translationError}</p>}
              {translationTask && (
                <div className="mt-3 rounded-lg border border-slate-200 p-3 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{languageLabel(translationTask.targetLanguage?.code)}</span>
                    <span className="chip">{translationTask.status}</span>
                    <span className="ms-auto text-slate-500">{translationTask.processedBlocks}/{translationTask.totalBlocks}</span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full bg-brand-500 transition-all" style={{ width: `${translationTask.progress}%` }} />
                  </div>
                  {translationTask.errorMessage && <p className="mt-2 break-words text-red-600">{translationTask.errorMessage}</p>}
                  {translationTask.status === 'COMPLETED' && translationTask.targetLanguage?.code && (
                    <Link
                      className="btn-primary mt-2 text-xs"
                      href={`/${locale}/documents/${id}/reader?language=${encodeURIComponent(translationTask.targetLanguage.code)}`}
                    >
                      <BookOpen size={13} /> {tr('openTranslation')}
                    </Link>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="card mt-6 p-7">
            <h2 className="mb-4 text-xl font-bold">{tr('downloadSection')}</h2>
            {message && <p className="mb-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-600">{message}</p>}
            <div className="space-y-3">
              {downloads?.original.available && (
                <button className="btn-secondary w-full justify-between" onClick={() => download('ORIGINAL', undefined, downloads.original.format)}>
                  <span>{tr('originalFile')} · {downloads.original.filename}</span><Download size={16} />
                </button>
              )}
              {downloads?.translations.filter((l) => l.available).map((l) => (
                <div key={l.code} className="rounded-lg border border-slate-200 p-4">
                  <div className="mb-3 flex items-center justify-between"><span className="text-sm font-bold">{l.name}</span><span className="chip">{l.code}</span></div>
                  <div className="flex flex-wrap gap-2">
                    {l.formats.map((format) => (
                      <button key={format} className="btn-secondary text-xs" onClick={() => download(format === 'bilingual' ? 'BILINGUAL' : 'TRANSLATION', l.code, format)}>
                        {format === 'bilingual' ? tr('bilingualFile') : format === 'tex' ? 'TeX (.zip)' : format.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

        </div>

        <div className="space-y-6">
          <div className="card p-6">
            <h2 className="mb-4 text-lg font-bold">{tr('details')}</h2>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">{tr('status')}</dt><dd className="font-semibold">{doc.status}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">{tr('visibility')}</dt><dd className="font-semibold">{doc.visibility}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">{tr('segments')}</dt><dd className="font-semibold">{doc._count?.blocks ?? 0}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">{tr('downloads')}</dt><dd className="font-semibold">{doc._count?.downloadHistory ?? 0}</dd></div>
            </dl>
          </div>

          <div className="card p-6">
            <h2 className="mb-4 text-lg font-bold">{tr('approved')} / {tr('pending')}</h2>
            <div className="space-y-2">
              {translations
                .filter((translation) => Boolean(translation.text?.trim()))
                .filter((translation) => !translation.languageCode || !publishedLanguageCodes.has(translation.languageCode))
                .slice(0, 20)
                .map((translation) => (
                  <div key={translation.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 p-2.5 text-xs">
                    <span className="flex items-center gap-1"><Star size={12} className="text-amber-500" /> {translation.averageScore.toFixed(1)}</span>
                    <span className="chip">{translation.status}</span>
                    <button className="font-semibold text-brand-600 hover:underline" onClick={() => approve(translation.id)}>{tr('approve')}</button>
                  </div>
                ))}
              {translations.filter((translation) => Boolean(translation.text?.trim())
                && (!translation.languageCode || !publishedLanguageCodes.has(translation.languageCode))).length === 0 && (
                <p className="text-sm text-slate-500">{tr('emptyState')}</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
