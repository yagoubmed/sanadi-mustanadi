'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Receipt, XCircle } from 'lucide-react';
import { endpoints, getToken, type PurchaseDto } from '../lib/api';
import { formatDate } from '../lib/format';
import { t, type Locale } from '../lib/i18n';
import { useToast } from './ToastProvider';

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

export function MyPurchasesView({ locale }: { locale: Locale }) {
  const [purchases, setPurchases] = useState<PurchaseDto[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  useEffect(() => {
    if (!getToken()) {
      window.location.href = `/${locale}/login`;
      return;
    }
    endpoints.myPurchases()
      .then(setPurchases)
      .catch((err) => setError(err instanceof Error ? err.message : tr('error')))
      .finally(() => setLoading(false));
  }, [locale]);

  const cancel = async (id: string) => {
    try {
      await endpoints.cancelPurchase(id);
      notify(tr('purchaseCancelled'), 'success');
      setPurchases(await endpoints.myPurchases());
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="flex items-center gap-2 text-3xl font-bold text-navy-900">
        <Receipt size={26} /> {tr('myPurchases')}
      </h1>
      <p className="mt-1 text-sm text-slate-500">{tr('purchaseConfirmHint')}</p>

      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-6 text-sm text-slate-500">{tr('loading')}</p>}

      {!loading && purchases.length === 0 && (
        <div className="card mt-6 p-8 text-center text-sm text-slate-500">
          <BookOpen size={28} className="mx-auto mb-3 text-slate-300" />
          {tr('noPurchases')}
          <div className="mt-4">
            <Link className="btn-primary text-xs" href={`/${locale}/library`}>{tr('library')}</Link>
          </div>
        </div>
      )}

      <div className="mt-6 space-y-3">
        {purchases.map((purchase) => {
          const statusKey = PURCHASE_KEYS[purchase.status as keyof typeof PURCHASE_KEYS] ?? 'pendingPayment';
          const languageName = locale === 'ar'
            ? purchase.publication.languageNameAr
            : locale === 'fr' ? purchase.publication.languageNameFr : purchase.publication.languageNameEn;
          return (
            <div key={purchase.id} className="card flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-navy-900">{purchase.publication.title}</p>
                <p className="text-xs text-slate-500">
                  {purchase.publication.documentTitle} · {languageName} · {formatDate(purchase.createdAt, locale)}
                </p>
              </div>
              <span className={`chip ${
                purchase.status === 'PAID' ? 'bg-emerald-50 text-emerald-700'
                  : purchase.status === 'PENDING' ? 'bg-amber-50 text-amber-800'
                    : 'bg-slate-100 text-slate-600'
              }`}>
                {tr(statusKey)}
              </span>
              <span className="text-sm font-semibold">{money(purchase.amountCents, purchase.currency, locale)}</span>
              <div className="flex gap-2">
                {purchase.status === 'PAID' && (
                  <Link className="btn-primary text-xs" href={`/${locale}/publications/${purchase.publication.id}`}>
                    <BookOpen size={14} /> {tr('readPublication')}
                  </Link>
                )}
                {purchase.status === 'PENDING' && (
                  <>
                    <Link className="btn-secondary text-xs" href={`/${locale}/publications/${purchase.publication.id}`}>
                      {tr('viewPublication')}
                    </Link>
                    <button className="btn-secondary text-xs text-red-700" onClick={() => void cancel(purchase.id)}>
                      <XCircle size={14} /> {tr('cancelPurchase')}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
