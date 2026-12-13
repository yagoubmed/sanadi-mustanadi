'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, Wallet } from 'lucide-react';
import {
  clearToken, endpoints, getToken,
  type CreditBalanceDto, type CreditEntryDto, type CreditRateDto,
} from '../lib/api';
import { formatDate, formatMoney } from '../lib/format';
import { t, type Locale } from '../lib/i18n';
import { useToast } from './ToastProvider';

const PAGE_SIZE = 20;

export function BalanceView({ locale }: { locale: Locale }) {
  const [balance, setBalance] = useState<CreditBalanceDto | null>(null);
  const [entries, setEntries] = useState<CreditEntryDto[]>([]);
  const [rates, setRates] = useState<CreditRateDto[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  const load = async () => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (status) params.set('status', status);
    setLoading(true);
    try {
      const [nextBalance, nextEntries, nextRates] = await Promise.all([
        endpoints.creditBalance(),
        endpoints.creditEntries(params.toString()),
        endpoints.creditRates(),
      ]);
      setBalance(nextBalance);
      setEntries(nextEntries.items);
      setTotal(nextEntries.total);
      setRates(nextRates);
      setError('');
    } catch (err) {
      const message = err instanceof Error ? err.message : tr('error');
      setError(message);
      if (message.includes('401')) {
        clearToken();
        window.location.href = `/${locale}/login`;
        return;
      }
      notify(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!getToken()) { window.location.href = `/${locale}/login`; return; }
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, page, status]);

  const cards = [
    { label: tr('outstandingCredit'), value: formatMoney(balance?.outstandingUsd ?? 0, locale) },
    { label: tr('settledCredit'), value: formatMoney(balance?.settledUsd ?? 0, locale) },
    { label: tr('earned'), value: formatMoney(balance?.earnedUsd ?? 0, locale) },
    { label: tr('outstanding'), value: String(balance?.outstandingCount ?? 0) },
  ];
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold text-navy-900"><Wallet size={26} /> {tr('balance')}</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">{tr('balanceHelp')}</p>
        </div>
        <button type="button" className="btn-secondary text-xs" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> {tr('search')}
        </button>
      </div>
      {error && <p className="mb-5 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="card p-5">
            <div className="text-2xl font-bold" dir="ltr">{card.value}</div>
            <div className="mt-1 text-xs text-slate-500">{card.label}</div>
          </div>
        ))}
      </div>

      <div className="card mb-8 p-5">
        <h2 className="mb-1 text-lg font-bold">{tr('adminCreditRates')}</h2>
        <p className="mb-4 text-xs text-slate-500">{tr('creditRateHelp')}</p>
        {rates.length === 0 ? (
          <p className="text-sm text-slate-500">{tr('noRows')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-3 py-2.5 text-start">{tr('languagePair')}</th>
                  <th className="px-3 py-2.5 text-start">{tr('usdPerWords')}</th>
                  <th className="px-3 py-2.5 text-start">{tr('wordBase')}</th>
                  <th className="px-3 py-2.5 text-start">{tr('correctionShare')}</th>
                </tr>
              </thead>
              <tbody>
                {rates.map((rate) => (
                  <tr key={rate.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className="px-3 py-2.5">
                      <span dir="ltr" className="inline-block font-medium">{rate.sourceLanguage.code} → {rate.targetLanguage.code}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span dir="ltr" className="inline-block tabular-nums">{formatMoney(rate.usdPerWords, locale)}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span dir="ltr" className="inline-block tabular-nums">{rate.wordBase}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span dir="ltr" className="inline-block tabular-nums">{Math.round(rate.correctionFactor * 100)}%</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card overflow-x-auto">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <h2 className="text-lg font-bold">{tr('adminCreditEntries')}</h2>
          <label className="ms-auto flex items-center gap-2 text-xs text-slate-500">
            {tr('status')}
            <select className="input w-auto py-1.5 text-xs" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }} aria-label={tr('status')}>
              <option value="">{tr('allStatuses')}</option>
              <option value="OUTSTANDING">{tr('outstanding')}</option>
              <option value="SETTLED">{tr('settled')}</option>
            </select>
          </label>
        </div>
        <table className="w-full min-w-[900px] table-fixed text-sm">
          <colgroup>
            <col style={{ width: '100px' }} />
            <col style={{ width: '165px' }} />
            <col style={{ width: '100px' }} />
            <col style={{ width: '75px' }} />
            <col style={{ width: '95px' }} />
            <col style={{ width: '90px' }} />
            <col style={{ width: '190px' }} />
            <col style={{ width: '70px' }} />
          </colgroup>
          <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
            <tr>
              <th className="px-3 py-3 text-start">{tr('createdAt')}</th>
              <th className="px-3 py-3 text-start">{tr('creditEntrySource')}</th>
              <th className="px-3 py-3 text-start">{tr('languagePair')}</th>
              <th className="px-3 py-3 text-start">{tr('sourceWords')}</th>
              <th className="px-3 py-3 text-start">{tr('amount')}</th>
              <th className="px-3 py-3 text-start">{tr('status')}</th>
              <th className="px-3 py-3 text-start">{tr('settlementNote')}</th>
              <th className="px-3 py-3 text-start">{tr('document')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 ? (
              <tr><td className="px-3 py-6 text-center text-slate-500" colSpan={8}>{loading ? tr('loading') : tr('noLedgerEntries')}</td></tr>
            ) : entries.map((entry) => (
              <tr key={entry.id} className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                <td className="whitespace-nowrap px-3 py-3 text-xs">{formatDate(entry.createdAt, locale)}</td>
                <td className="px-3 py-3">
                  <span className="chip whitespace-nowrap">{entry.sourceType === 'CORRECTION_ACCEPTED' ? tr('correctionAccepted') : tr('translationApproval')}</span>
                  <div className="mt-1 text-xs text-slate-500">
                    <span dir="ltr" className="inline-block">{Math.round(entry.factor * 100)}%</span> · {entry.rateSource}
                  </div>
                </td>
                <td className="whitespace-nowrap px-3 py-3">
                  <span dir="ltr" className="inline-block font-medium">{entry.sourceLanguageCode} → {entry.targetLanguageCode}</span>
                </td>
                <td className="px-3 py-3">
                  <span dir="ltr" className="inline-block tabular-nums">{entry.sourceWords}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-semibold">
                  <span dir="ltr" className="inline-block tabular-nums">{formatMoney(entry.amountUsd, locale)}</span>
                </td>
                <td className="px-3 py-3">
                  <span className={`chip whitespace-nowrap ${entry.status === 'SETTLED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                    {entry.status === 'SETTLED' ? tr('settled') : tr('outstanding')}
                  </span>
                </td>
                <td className="px-3 py-3 text-xs text-slate-500">
                  <div className="line-clamp-2 break-words" title={entry.settlementNote ?? undefined}>{entry.settlementNote ?? '—'}</div>
                </td>
                <td className="px-3 py-3">
                  {entry.documentId
                    ? <Link className="font-semibold text-brand-600 hover:underline" href={`/${locale}/documents/${entry.documentId}`}>{tr('details')}</Link>
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 p-4 text-xs text-slate-500">
          <span>{tr('total')}: {total}</span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-secondary px-3 py-1.5 text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft size={15} /> {tr('previous')}
            </button>
            <span>{page} / {totalPages}</span>
            <button type="button" className="btn-secondary px-3 py-1.5 text-xs" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              {tr('next')} <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
