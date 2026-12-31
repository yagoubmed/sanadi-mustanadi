'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, BookOpen, Download, FileText, Lock, Maximize2, Minimize2, ShieldCheck } from 'lucide-react';
import { api, endpoints, getToken, type PublicationDto } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { useToast } from './ToastProvider';

const STATUS_KEYS = {
  PUBLISHED: 'published',
  PROCESSING: 'processing',
  FAILED: 'failed',
  UNPUBLISHED: 'unpublished',
} as const;

const PURCHASE_KEYS = {
  PENDING: 'pendingPayment',
  PAID: 'purchasePaid',
  CANCELLED: 'purchaseCancelled',
  REFUNDED: 'purchaseRefunded',
} as const;

function formatPrice(priceCents: number, currency: string, locale: Locale): string {
  try {
    return new Intl.NumberFormat(locale === 'ar' ? 'ar' : locale === 'fr' ? 'fr-FR' : 'en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 2,
    }).format(priceCents / 100);
  } catch {
    return `${(priceCents / 100).toFixed(2)} ${currency}`;
  }
}

export function PublicationView({ locale, id }: { locale: Locale; id: string }) {
  const [publication, setPublication] = useState<PublicationDto | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const viewerRef = useRef<HTMLDivElement>(null);
  const readingRecorded = useRef<string | null>(null);
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  useEffect(() => {
    const sync = () => setFullScreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  const toggleFullScreen = useCallback(async () => {
    const element = viewerRef.current;
    if (!element) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setFullScreen(false);
      } else if (element.requestFullscreen) {
        await element.requestFullscreen();
        setFullScreen(true);
      } else {
        setFullScreen((previous) => !previous);
      }
    } catch {
      // Browsers that block the Fullscreen API still get a viewport-filling overlay.
      setFullScreen((previous) => !previous);
    }
  }, []);

  const load = useCallback(async (loadPdf: boolean) => {
    try {
      const fresh = await endpoints.publication(id);
      setPublication(fresh);
      setError('');
      // Record a reading event once per publication/document (powers dashboard "Reading history").
      if (fresh.document?.id && readingRecorded.current !== fresh.document.id) {
        readingRecorded.current = fresh.document.id;
        api(`/documents/${fresh.document.id}/reading`, {
          method: 'POST',
          body: JSON.stringify({ language: fresh.language?.code, progress: 0 }),
        }).catch(() => undefined);
      }
      if (loadPdf && fresh.contentReady && fresh.hasAccess) {
        const content = await endpoints.publicationContent(id);
        setPdfUrl(content.url);
      }
      return fresh;
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('error'));
      return null;
    }
  }, [id, locale]);

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    if (publication?.status !== 'PROCESSING') return;
    const timer = setInterval(() => { void load(true); }, 3000);
    return () => clearInterval(timer);
  }, [publication?.status, load]);

  const buy = async () => {
    if (!getToken()) {
      window.location.href = `/${locale}/login`;
      return;
    }
    setBusy(true);
    try {
      await endpoints.purchasePublication(id);
      notify(tr('purchasePending'), 'success');
      await load(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    try {
      const content = await endpoints.publicationContent(id, true);
      window.location.href = content.url;
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    }
  };

  if (!publication && !error) {
    return <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-slate-500">{tr('loading')}</div>;
  }

  if (!publication) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</p>
        <Link className="btn-secondary mt-4 inline-flex" href={`/${locale}/library`}>
          <ArrowLeft size={15} /> {tr('backToLibrary')}
        </Link>
      </div>
    );
  }

  const languageName = locale === 'ar'
    ? publication.language.nameAr
    : locale === 'fr' ? publication.language.nameFr : publication.language.nameEn;
  const statusKey = STATUS_KEYS[publication.status] ?? 'unpublished';
  const purchase = publication.purchase;
  const purchaseKey = purchase ? PURCHASE_KEYS[purchase.status as keyof typeof PURCHASE_KEYS] : null;
  const priceLabel = publication.access === 'PAID'
    ? formatPrice(publication.priceCents, publication.currency, locale)
    : tr('freeAccess');
  const editions = publication.editions ?? [];
  const editionLabel = (edition: NonNullable<PublicationDto['editions']>[number]) =>
    locale === 'ar' ? edition.nameAr : locale === 'fr' ? edition.nameFr : edition.nameEn;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link className="inline-flex items-center gap-1 text-brand-600 hover:underline" href={`/${locale}/library`}>
          <ArrowLeft size={15} /> {tr('backToLibrary')}
        </Link>
        {publication.canManage && (
          <Link className="btn-secondary text-xs" href={`/${locale}/documents/${publication.documentId}`}>
            {tr('managePublication')}
          </Link>
        )}
      </div>

      {editions.length > 1 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">{tr('availableEditions')}</span>
          {editions.map((edition) => {
            const current = edition.id === publication.id;
            return (
              <Link
                key={edition.id}
                href={`/${locale}/publications/${edition.id}`}
                className={`chip transition ${
                  current
                    ? 'bg-brand-600 text-white'
                    : 'hover:bg-brand-50 hover:text-brand-700'
                }`}
                aria-current={current ? 'page' : undefined}
              >
                {editionLabel(edition)}
                {edition.isOriginal ? ` · ${tr('originalEdition')}` : ''}
                {edition.access === 'PAID' ? ` · ${tr('paidAccess')}` : ''}
              </Link>
            );
          })}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-start gap-5 border-b border-slate-100 p-6">
          <div className="flex h-28 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-navy-800 to-navy-950 text-white">
            {publication.document.coverUrl ? (
              <img src={publication.document.coverUrl} alt={publication.document.title} className="h-full w-full object-cover" />
            ) : (
              <BookOpen size={28} className="opacity-80" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`chip ${publication.status === 'PUBLISHED' ? 'bg-emerald-50 text-emerald-700' : publication.status === 'FAILED' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
                {tr(statusKey)}
              </span>
              <span className={`chip ${publication.access === 'PAID' ? 'bg-amber-50 text-amber-800' : 'bg-brand-50 text-brand-700'}`}>
                {priceLabel}
              </span>
              <span className="chip">{languageName}</span>
              {publication.isOriginal && <span className="chip">{tr('originalEdition')}</span>}
            </div>
            <h1 className="mt-3 text-2xl font-bold text-navy-900">{publication.title}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {publication.document.authorName || tr('author')} · {publication.document.title}
            </p>
            {publication.summary && <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">{publication.summary}</p>}
          </div>
        </div>

        <div className="p-6">
          {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

          {publication.status === 'PROCESSING' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
              {tr('pdfPreparing')}
            </div>
          )}

          {publication.status === 'FAILED' && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
              <p className="font-semibold">{tr('pdfFailed')}</p>
              {publication.errorMessage && <p className="mt-1">{publication.errorMessage}</p>}
            </div>
          )}

          {publication.status !== 'PROCESSING' && publication.status !== 'FAILED' && (
            publication.hasAccess ? (
              <div
                ref={viewerRef}
                className={fullScreen ? 'fixed inset-0 z-50 flex flex-col bg-slate-900' : 'flex flex-col'}
              >
                <div className={fullScreen
                  ? 'flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-2'
                  : 'mb-3 flex flex-wrap items-center justify-between gap-2'}
                >
                  <p className={`flex items-center gap-2 text-sm font-semibold ${fullScreen ? 'text-white' : 'text-navy-900'}`}>
                    <ShieldCheck size={16} className="text-emerald-600" /> {tr('readHint')}
                  </p>
                  <div className="flex gap-2">
                    <button className="btn-secondary text-xs" onClick={() => void download()}>
                      <Download size={14} /> {tr('downloadPdf')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleFullScreen()}
                      aria-label={fullScreen ? tr('exitFullScreen') : tr('fullScreen')}
                      title={fullScreen ? tr('exitFullScreen') : tr('fullScreen')}
                      className={fullScreen
                        ? 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700'
                        : 'btn-secondary text-xs'}
                    >
                      {fullScreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                      {fullScreen ? tr('exitFullScreen') : tr('fullScreen')}
                    </button>
                  </div>
                </div>
                {pdfUrl ? (
                  <iframe
                    key={pdfUrl}
                    src={pdfUrl}
                    title={publication.title}
                    className={fullScreen
                      ? 'min-h-0 w-full flex-1 border-0 bg-slate-100'
                      : 'h-[calc(100vh-240px)] min-h-[560px] w-full rounded-xl border border-slate-200 bg-slate-50'}
                  />
                ) : (
                  <div className="flex h-64 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-500">
                    {tr('loading')}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center">
                <Lock size={30} className="mx-auto text-amber-600" />
                <p className="mt-3 text-sm text-slate-600">{tr('purchaseRequired')}</p>
                <p className="mt-2 text-2xl font-bold text-navy-900">{priceLabel}</p>
                {purchase && purchaseKey && (purchase.status === 'PENDING' || purchase.status === 'PAID') ? (
                  <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    <p className="font-semibold">{tr(purchaseKey)}</p>
                    {purchase.status === 'PENDING' && <p className="mt-1">{tr('purchasePending')}</p>}
                    <Link className="mt-2 inline-block font-semibold text-brand-700 hover:underline" href={`/${locale}/purchases`}>
                      {tr('myPurchases')}
                    </Link>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {purchase && purchaseKey && (
                      <p className="w-full text-sm font-semibold text-slate-700">{tr(purchaseKey)}</p>
                    )}
                    <button className="btn-primary" disabled={busy} onClick={() => void buy()}>
                      <FileText size={15} /> {busy ? tr('buying') : tr('buy')} · {priceLabel}
                    </button>
                    {!getToken() && <p className="w-full text-xs text-slate-500">{tr('loginToBuy')}</p>}
                    <Link className="text-xs text-brand-600 hover:underline" href={`/${locale}/purchases`}>
                      {tr('myPurchases')}
                    </Link>
                  </div>
                )}
              </div>
            )
          )}

          {publication.status === 'UNPUBLISHED' && publication.canManage && (
            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">{tr('unpublished')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
