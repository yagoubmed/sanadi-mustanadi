'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, CheckCircle2, MessageSquare, PenLine } from 'lucide-react';
import { endpoints, getToken, type ManualTranslationRequestDto } from '../lib/api';
import { t, type Locale } from '../lib/i18n';

export function ManualTranslationQueueView({ locale }: { locale: Locale }) {
  const [items, setItems] = useState<ManualTranslationRequestDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  useEffect(() => {
    if (!getToken()) { window.location.href = `/${locale}/login`; return; }
    let active = true;
    setLoading(true);
    endpoints.manualTranslationRequests()
      .then((result) => { if (active) setItems(result); })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : tr('error')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [locale]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold text-navy-900">{tr('manualTranslationQueue')}</h1>
        <Link href={`/${locale}/dashboard`} className="btn-secondary text-xs">{tr('dashboard')}</Link>
      </div>
      <p className="mb-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-800">{tr('manualTranslationQueueHint')}</p>
      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading && <p className="text-sm text-slate-500">{tr('loading')}</p>}
      {!loading && !error && items.length === 0 && (
        <div className="card p-8 text-center text-sm text-slate-500">{tr('noPendingManualTranslations')}</div>
      )}
      <div className="space-y-3">
        {items.map((item) => {
          const progress = item.totalParagraphs > 0
            ? Math.round((item.approvedParagraphs / item.totalParagraphs) * 100)
            : 0;
          return (
            <div key={item.id} className="card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <Link href={`/${locale}/documents/${item.documentId}`} className="text-base font-bold text-navy-900 hover:text-brand-700">
                    {item.title}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="chip">{item.originalLanguageCode.toUpperCase()} → {item.targetLanguageCode.toUpperCase()}</span>
                    <span>{tr('requestedBy')}: {item.requestedBy}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {item.canSuggest && (
                    <Link
                      className="btn-secondary flex items-center gap-1 text-xs"
                      href={`/${locale}/documents/${item.documentId}/reader?language=${encodeURIComponent(item.targetLanguageCode)}`}
                    >
                      <BookOpen size={13} /> {tr('proposeTranslations')}
                    </Link>
                  )}
                  {(item.canSuggest || item.isOwner) && (
                    <Link
                      className={`${item.isOwner ? 'btn-primary' : 'btn-secondary'} flex items-center gap-1 text-xs`}
                      href={`/${locale}/documents/${item.documentId}/translate?language=${encodeURIComponent(item.targetLanguageCode)}`}
                    >
                      <PenLine size={13} /> {tr('manualTranslation')}
                    </Link>
                  )}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <span className="flex items-center gap-1"><CheckCircle2 size={13} className="text-brand-600" /> {tr('approvedParagraphs')}: {item.approvedParagraphs} / {item.totalParagraphs}</span>
                <span>{tr('pendingParagraphs')}: {item.pendingParagraphs}</span>
                <span className="flex items-center gap-1"><MessageSquare size={13} /> {tr('suggestions')}: {item.suggestionCount}</span>
                <span className="ms-auto font-semibold text-brand-700">{progress}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
