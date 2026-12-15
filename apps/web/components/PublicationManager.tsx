'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BookOpen, CheckCircle2, ExternalLink, RefreshCw, ShoppingBag, XCircle } from 'lucide-react';
import { endpoints, type PublicationEditionDto, type PublicationManagerDto } from '../lib/api';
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

function money(cents: number, currency: string, locale: Locale): string {
  try {
    return new Intl.NumberFormat(locale === 'ar' ? 'ar' : locale === 'fr' ? 'fr-FR' : 'en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

export function PublicationManager({
  locale,
  documentId,
  onChanged,
}: {
  locale: Locale;
  documentId: string;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<PublicationManagerDto | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const replaceFileRef = useRef<HTMLInputElement | null>(null);
  const [languageCode, setLanguageCode] = useState('');
  const [access, setAccess] = useState<'FREE' | 'PAID'>('FREE');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [summary, setSummary] = useState('');
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  const load = useCallback(async () => {
    try {
      const fresh = await endpoints.documentPublications(documentId);
      setData(fresh);
      setError('');
      return fresh;
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('error'));
      return null;
    }
  }, [documentId, locale]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!data?.publications.some((publication) => publication.status === 'PROCESSING')) return;
    const timer = setInterval(() => { void load(); }, 3000);
    return () => clearInterval(timer);
  }, [data?.publications, load]);

  const editionLabel = (edition: PublicationEditionDto) => {
    const name = locale === 'ar' ? edition.nameAr
      : locale === 'fr' ? edition.nameFr : edition.nameEn;
    return edition.isOriginal ? `${name} Â· ${tr('originalEdition')}` : name;
  };

  const selectEdition = (edition: PublicationEditionDto) => {
    setLanguageCode(edition.languageCode);
    setAccess(edition.publication?.access ?? 'FREE');
    setPrice(edition.publication?.priceCents ? String(edition.publication.priceCents / 100) : '');
    setCurrency(edition.publication?.currency ?? 'USD');
    setSummary(edition.publication?.summary ?? '');
  };

  const publish = async (target: PublicationEditionDto | null) => {
    const code = target?.languageCode || languageCode;
    if (!code) {
      setError(tr('chooseTargetLanguage'));
      return;
    }
    const amount = access === 'PAID' ? Number(price.replace(',', '.')) : 0;
    if (access === 'PAID' && (!Number.isFinite(amount) || amount <= 0)) {
      setError(tr('priceInvalid'));
      return;
    }
    setBusy(code);
    setError('');
    try {
      await endpoints.publishEdition(documentId, {
        languageCode: code,
        access,
        ...(access === 'PAID' ? { priceCents: Math.round(amount * 100), currency } : {}),
        ...(summary.trim() ? { summary: summary.trim() } : {}),
      });
      notify(tr('publishing'), 'success');
      const fresh = await load();
      const edition = fresh?.editions.find((item) => item.languageCode === code);
      if (edition) selectEdition(edition);
      onChanged?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy('');
    }
  };

  const unpublish = async (id: string) => {
    setBusy(id);
    try {
      await endpoints.unpublishPublication(id);
      notify(tr('unpublished'), 'success');
      await load();
      onChanged?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy('');
    }
  };

  const updateTerms = async (id: string) => {
    const amount = access === 'PAID' ? Number(price.replace(',', '.')) : 0;
    if (access === 'PAID' && (!Number.isFinite(amount) || amount <= 0)) {
      setError(tr('priceInvalid'));
      return;
    }
    setBusy(id);
    try {
      await endpoints.updatePublication(id, {
        access,
        priceCents: access === 'PAID' ? Math.round(amount * 100) : 0,
        currency,
        ...(summary.trim() ? { summary: summary.trim() } : {}),
      });
      notify(tr('save'), 'success');
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy('');
    }
  };

  const replacePublishedFile = async (publicationId: string, file: File | null | undefined) => {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      const message = tr('pdfOnly');
      setError(message);
      notify(message, 'error');
      return;
    }
    setBusy(publicationId);
    try {
      await endpoints.replacePublicationFile(publicationId, file);
      notify(tr('pdfReplaced'), 'success');
      await load();
      onChanged?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy('');
      if (replaceFileRef.current) replaceFileRef.current.value = '';
    }
  };
  const purchaseAction = async (id: string, action: 'confirm' | 'cancel' | 'refund') => {
    setBusy(id);
    try {
      if (action === 'confirm') await endpoints.confirmPurchase(id);
      if (action === 'cancel') await endpoints.cancelPurchase(id);
      if (action === 'refund') await endpoints.refundPurchase(id);
      notify(tr('save'), 'success');
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy('');
    }
  };

  if (!data && !error) {
    return <div className="card mt-6 p-7 text-sm text-slate-500">{tr('loading')}</div>;
  }

  if (!data) {
    return (
      <div className="card mt-6 p-7">
        <h2 className="mb-3 text-lg font-bold">{tr('publications')}</h2>
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  const selected = data.editions.find((edition) => edition.languageCode === languageCode)
    ?? data.editions.find((edition) => edition.isOriginal)
    ?? data.editions[0];
  const selectedPublication = selected?.publication ?? null;
  const pendingPurchases = data.purchases.filter((purchase) => purchase.status === 'PENDING');
  const paidPurchases = data.purchases.filter((purchase) => purchase.status === 'PAID');

  return (
    <div className="card mt-6 p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{tr('publications')}</h2>
          <p className="mt-1 text-sm text-slate-600">{tr('publicationHint')}</p>
        </div>
        <button className="btn-secondary text-xs" onClick={() => void load()}>
          <RefreshCw size={14} /> {tr('retry')}
        </button>
      </div>

      {error && <p className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-700">{error}</p>}

      <div className="mt-4 grid gap-2 md:grid-cols-2">
        {data.editions.map((edition) => {
          const publication = edition.publication;
          const statusKey = publication ? STATUS_KEYS[publication.status] : null;
          return (
            <button
              type="button"
              key={edition.languageCode}
              onClick={() => selectEdition(edition)}
              className={`rounded-xl border p-3 text-start text-sm transition ${
                selected?.languageCode === edition.languageCode
                  ? 'border-brand-400 bg-brand-50/60'
                  : 'border-slate-200 bg-white hover:border-brand-300'
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-navy-900">{editionLabel(edition)}</span>
                <span className={`chip ${edition.complete ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                  {edition.complete ? tr('complete') : tr('incomplete')}
                </span>
                {statusKey && <span className="chip">{tr(statusKey)}</span>}
                {publication?.access === 'PAID' && (
                  <span className="chip bg-amber-50 text-amber-800">
                    {money(publication.priceCents, publication.currency, locale)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {edition.approvedCount}/{edition.translatableCount}
              </p>
              {publication?.errorMessage && (
                <p className="mt-1 break-words text-[11px] text-red-600">{publication.errorMessage}</p>
              )}
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="mt-5 rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-navy-900">
              {tr('publishEdition')} Â· {editionLabel(selected)}
            </h3>
            {selectedPublication && (
              <Link className="btn-secondary text-xs" href={`/${locale}/publications/${selectedPublication.id}`}>
                <ExternalLink size={14} /> {tr('viewPublication')}
              </Link>
            )}
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{tr('edition')}</label>
              <select
                className="input"
                value={selected?.languageCode ?? ''}
                onChange={(event) => {
                  const edition = data.editions.find((item) => item.languageCode === event.target.value);
                  if (edition) selectEdition(edition);
                }}
              >
                {data.editions.map((edition) => (
                  <option key={edition.languageCode} value={edition.languageCode}>
                    {editionLabel(edition)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">{tr('salePrice')}</label>
              <div className="flex gap-2">
                <select
                  className="input !w-28"
                  value={access}
                  onChange={(event) => setAccess(event.target.value as 'FREE' | 'PAID')}
                >
                  <option value="FREE">{tr('freeAccess')}</option>
                  <option value="PAID">{tr('paidAccess')}</option>
                </select>
                {access === 'PAID' && (
                  <>
                    <input
                      className="input"
                      inputMode="decimal"
                      min="0"
                      placeholder="9.99"
                      value={price}
                      onChange={(event) => setPrice(event.target.value)}
                    />
                    <input
                      className="input !w-20 uppercase"
                      maxLength={3}
                      value={currency}
                      onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                    />
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="mt-3">
            <label className="label">{tr('summary') ?? 'Summary'}</label>
            <textarea
              className="input min-h-16"
              maxLength={4000}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
            />
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="btn-primary text-xs"
              disabled={busy !== '' || (!selected.complete && !selectedPublication)}
              onClick={() => void publish(selected)}
            >
              <BookOpen size={14} />
              {busy !== '' ? tr('publishing') : selectedPublication ? tr('republish') : tr('publishEdition')}
            </button>
            {selectedPublication && (
              <>
                <button
                  className="btn-secondary text-xs"
                  disabled={busy !== ''}
                  onClick={() => void updateTerms(selectedPublication.id)}
                >
                  <CheckCircle2 size={14} /> {tr('save')}
                </button>
                <input
                  ref={replaceFileRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    void replacePublishedFile(selectedPublication.id, file);
                  }}
                />
                <button
                  className="btn-secondary text-xs"
                  disabled={busy !== '' || selectedPublication.status !== 'PUBLISHED'}
                  onClick={() => replaceFileRef.current?.click()}
                  title={tr('replacePdfHint')}
                >
                  {busy === selectedPublication.id ? tr('replacingPdf') : tr('replacePdf')}
                </button>
                <button
                  className="btn-secondary text-xs text-red-700"
                  disabled={busy !== ''}
                  onClick={() => void unpublish(selectedPublication.id)}
                >
                  <XCircle size={14} /> {tr('unpublish')}
                </button>
              </>
            )}
          </div>
          {!selected.complete && !selectedPublication && (
            <p className="mt-2 text-xs text-amber-700">
              {locale === 'ar'
                ? 'ÙŠØ¬Ø¨ Ø§Ø¹ØªÙ…Ø§Ø¯ ÙƒÙ„ Ø§Ù„ÙÙ‚Ø±Ø§Øª Ù‚Ø¨Ù„ Ø§Ù„Ù†Ø´Ø±.'
                : locale === 'fr'
                  ? 'Tous les paragraphes doivent Ãªtre approuvÃ©s avant la publication.'
                  : 'Every paragraph must be approved before publishing.'}
            </p>
          )}
        </div>
      )}

      <div className="mt-6">
        <h3 className="mb-2 flex items-center gap-2 font-semibold text-navy-900">
          <ShoppingBag size={16} /> {tr('pendingPurchases')}
        </h3>
        <p className="mb-3 text-xs text-slate-500">{tr('purchaseConfirmHint')}</p>
        {pendingPurchases.length === 0 && <p className="text-sm text-slate-500">{tr('noPurchases')}</p>}
        <div className="space-y-2">
          {pendingPurchases.map((purchase) => (
            <div key={purchase.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm">
              <div>
                <p className="font-semibold">{purchase.buyer.displayName}</p>
                <p className="text-xs text-slate-500">{purchase.buyer.email}</p>
              </div>
              <span className="chip">{money(purchase.amountCents, purchase.currency, locale)}</span>
              <div className="flex gap-2">
                <button
                  className="btn-primary text-xs"
                  disabled={busy !== ''}
                  onClick={() => void purchaseAction(purchase.id, 'confirm')}
                >
                  {tr('confirmPurchase')}
                </button>
                <button
                  className="btn-secondary text-xs"
                  disabled={busy !== ''}
                  onClick={() => void purchaseAction(purchase.id, 'cancel')}
                >
                  {tr('cancelPurchase')}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6">
        <h3 className="mb-2 font-semibold text-navy-900">{tr('sales')}</h3>
        <p className="mb-3 text-sm text-slate-600">
          {tr('salesRevenue')}: {money(data.publications.reduce((sum, publication) => sum + publication.grossCents, 0), 'USD', locale)}
          {' Â· '}
          {data.publications.reduce((sum, publication) => sum + publication.salesCount, 0)}
        </p>
        {paidPurchases.length === 0 && <p className="text-sm text-slate-500">{tr('noPurchases')}</p>}
        <div className="space-y-2">
          {paidPurchases.map((purchase) => (
            <div key={purchase.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 p-3 text-sm">
              <div>
                <p className="font-semibold">{purchase.buyer.displayName}</p>
                <p className="text-xs text-slate-500">{purchase.buyer.email}</p>
              </div>
              <span className="chip bg-emerald-50 text-emerald-700">{tr(PURCHASE_KEYS.PAID)}</span>
              <span className="text-xs text-slate-500">{money(purchase.amountCents, purchase.currency, locale)}</span>
              <button
                className="btn-secondary text-xs text-red-700"
                disabled={busy !== ''}
                onClick={() => void purchaseAction(purchase.id, 'refund')}
              >
                {tr('refundPurchase')}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


