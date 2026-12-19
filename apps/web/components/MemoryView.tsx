'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Database, ExternalLink, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { api } from '../lib/api';
import { t, type Locale, type TranslationKey } from '../lib/i18n';
import { useToast } from './ToastProvider';

interface MemoryEntry {
  id: string;
  sourceText: string;
  translatedText: string;
  sourceLanguage: string | null;
  targetLanguage: string | null;
  document: { id: string; title: string | null } | null;
  provider: string | null;
  model: string | null;
  translator: string | null;
  qualityScore: number;
  reuseCount: number;
  createdAt: string | null;
  approvedAt: string | null;
}

interface SearchResult extends MemoryEntry {
  matchType: string;
  score: number;
  vectorScore: number | null;
  embeddingProvider: string | null;
}

interface Dashboard {
  total: number;
  approved: number;
  reusable: number;
  totalReuse: number;
  byLanguage: { language: string | null; name: string | null; count: number }[];
  languagePairs: { sourceLanguage: string | null; targetLanguage: string | null; count: number }[];
  top: MemoryEntry[];
}

interface EntriesResponse {
  items: MemoryEntry[];
  total: number;
  page: number;
  pageSize: number;
}

const matchLabels: Record<Locale, Record<string, string>> = {
  ar: { EXACT: 'مطابقة تامة', NORMALIZED: 'مطابقة بعد التطبيع', VECTOR: 'مطابقة شبهية', LEXICAL: 'مطابقة لفظية' },
  en: { EXACT: 'Exact', NORMALIZED: 'Normalized', VECTOR: 'Similar', LEXICAL: 'Lexical' },
  fr: { EXACT: 'Exacte', NORMALIZED: 'Normalisée', VECTOR: 'Similaire', LEXICAL: 'Lexicale' },
};

export function MemoryView({ locale }: { locale: Locale }) {
  const tr = (key: TranslationKey) => t(locale, key);
  const notify = useToast();
  const [data, setData] = useState<Dashboard | null>(null);
  const [entries, setEntries] = useState<EntriesResponse | null>(null);
  const [entriesLoading, setEntriesLoading] = useState(true);
  const [query, setQuery] = useState({ sourceText: '', sourceLanguage: 'en', targetLanguage: 'ar' });
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState('');
  const [browseText, setBrowseText] = useState('');
  const [filters, setFilters] = useState({ sourceLanguage: '', targetLanguage: '', search: '', sort: 'recent', page: 1 });

  const sourceOptions = useMemo(() => {
    const codes = (data?.languagePairs ?? []).map((pair) => pair.sourceLanguage).filter((code): code is string => Boolean(code));
    return [...new Set(codes)].sort();
  }, [data]);
  const targetOptions = useMemo(() => {
    const codes = (data?.languagePairs ?? []).map((pair) => pair.targetLanguage).filter((code): code is string => Boolean(code));
    return [...new Set(codes)].sort();
  }, [data]);
  const sources = sourceOptions.length ? sourceOptions : ['en'];
  const targets = targetOptions.length ? targetOptions : ['ar'];

  useEffect(() => {
    let active = true;
    api<Dashboard>('/translation-memory/dashboard')
      .then((dashboard) => {
        if (!active) return;
        setData(dashboard);
        const dashboardSources = [...new Set((dashboard.languagePairs ?? []).map((pair) => pair.sourceLanguage).filter((code): code is string => Boolean(code)))];
        const dashboardTargets = [...new Set((dashboard.languagePairs ?? []).map((pair) => pair.targetLanguage).filter((code): code is string => Boolean(code)))];
        const firstSource = dashboardSources[0];
        const firstTarget = dashboardTargets[0];
        if (firstSource) {
          setQuery((current) => ({ ...current, sourceLanguage: dashboardSources.includes(current.sourceLanguage) ? current.sourceLanguage : firstSource }));
        }
        if (firstTarget) {
          setQuery((current) => ({ ...current, targetLanguage: dashboardTargets.includes(current.targetLanguage) ? current.targetLanguage : firstTarget }));
        }
        if (firstSource || firstTarget) {
          setFilters((current) => ({
            ...current,
            sourceLanguage: firstSource ?? current.sourceLanguage,
            targetLanguage: firstTarget ?? current.targetLanguage,
          }));
        }
      })
      .catch(() => { if (active) notify(tr('memoryEntriesFailed'), 'error'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setEntriesLoading(true);
    const params = new URLSearchParams({ page: String(filters.page), pageSize: '12' });
    if (filters.sourceLanguage) params.set('sourceLanguage', filters.sourceLanguage);
    if (filters.targetLanguage) params.set('targetLanguage', filters.targetLanguage);
    if (filters.search) params.set('search', filters.search);
    if (filters.sort) params.set('sort', filters.sort);
    api<EntriesResponse>(`/translation-memory/entries?${params}`)
      .then((response) => { if (active) setEntries(response); })
      .catch(() => {
        if (!active) return;
        setEntries({ items: [], total: 0, page: filters.page, pageSize: 12 });
        notify(tr('memoryEntriesFailed'), 'error');
      })
      .finally(() => { if (active) setEntriesLoading(false); });
    return () => { active = false; };
  }, [filters.sourceLanguage, filters.targetLanguage, filters.search, filters.sort, filters.page]);

  const runSearch = async (override?: Partial<typeof query>) => {
    const next = { ...query, ...override };
    if (override) setQuery(next);
    if (!next.sourceText.trim()) {
      setResults([]);
      setMessage(tr('emptyState'));
      return;
    }
    setSearching(true);
    setMessage('');
    try {
      const params = new URLSearchParams(next);
      const found = await api<SearchResult[]>(`/translation-memory/search?${params}`);
      setResults(found);
      setMessage(found.length ? '' : tr('emptyState'));
      notify(tr('memorySearchDone').replace('{{count}}', String(found.length)), 'success');
    } catch {
      setResults([]);
      setMessage(tr('memorySearchFailed'));
      notify(tr('memorySearchFailed'), 'error');
    } finally {
      setSearching(false);
    }
  };

  const searchWithEntry = async (entry: MemoryEntry) => {
    const next = {
      sourceText: entry.sourceText,
      sourceLanguage: entry.sourceLanguage || sources[0],
      targetLanguage: entry.targetLanguage || targets[0],
    };
    document.getElementById('memory-search-input')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await runSearch(next);
  };

  const formatDate = (value: string | null) => {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString(locale === 'ar' ? 'ar' : locale === 'fr' ? 'fr-FR' : 'en-US', {
      year: 'numeric', month: 'short', day: 'numeric',
    });
  };

  const totalPages = Math.max(1, Math.ceil((entries?.total ?? 0) / (entries?.pageSize ?? 12)));
  const hasVectorMatch = results.some((result) => result.embeddingProvider);
  const pageDirection = (code: string | null) => (code === 'ar' ? 'rtl' : 'ltr');

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <header className="mb-7">
        <h1 className="flex items-center gap-2 text-3xl font-bold text-navy-900"><Database size={28} /> {tr('memory')}</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">{tr('memoryHelp')}</p>
      </header>

      <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5" aria-label={tr('memory')}>
        {[
          [tr('segments'), data?.total],
          [tr('approved'), data?.approved],
          [tr('memoryEligible'), data?.reusable],
          [tr('memoryReuse'), data?.totalReuse],
          [tr('memoryPairs'), data?.languagePairs.length],
        ].map(([label, value]) => (
          <div key={String(label)} className="card p-5">
            <div className="text-2xl font-bold">{value ?? '—'}</div>
            <div className="mt-1 text-xs text-slate-500">{label}</div>
          </div>
        ))}
      </section>

      <section className="card mb-6 p-6">
        <h2 className="mb-1 text-lg font-bold">{tr('memorySearchTitle')}</h2>
        <p className="mb-4 text-xs leading-5 text-slate-500">{tr('memorySearchHint')}</p>
        <form
          className="grid gap-3 md:grid-cols-[1fr_150px_150px_auto]"
          onSubmit={(event) => { event.preventDefault(); void runSearch(); }}
        >
          <input
            id="memory-search-input"
            className="input"
            placeholder={tr('memoryTextPlaceholder')}
            value={query.sourceText}
            onChange={(event) => setQuery({ ...query, sourceText: event.target.value })}
          />
          <select className="input" aria-label={tr('memorySourceLanguage')} value={query.sourceLanguage} onChange={(event) => setQuery({ ...query, sourceLanguage: event.target.value })}>
            {sources.map((code) => <option key={code} value={code}>{code.toUpperCase()}</option>)}
          </select>
          <select className="input" aria-label={tr('memoryTargetLanguage')} value={query.targetLanguage} onChange={(event) => setQuery({ ...query, targetLanguage: event.target.value })}>
            {targets.map((code) => <option key={code} value={code}>{code.toUpperCase()}</option>)}
          </select>
          <button className="btn-primary" type="submit" disabled={searching}>
            <Search size={15} /> {searching ? tr('loading') : tr('search')}
          </button>
        </form>
        {message && <p role="status" className="mt-4 text-sm text-slate-500">{message}</p>}
        {hasVectorMatch && (
          <p className="mt-3 text-xs text-slate-500">
            {tr('memoryEmbeddingNote').replace('{{provider}}', results.find((result) => result.embeddingProvider)?.embeddingProvider ?? '')}
          </p>
        )}
        <div className="mt-4 space-y-3">
          {results.map((result) => (
            <article key={result.id} className="rounded-lg border border-slate-200 p-4 text-sm">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="chip">{matchLabels[locale][result.matchType] ?? result.matchType}</span>
                <span className="text-xs text-slate-500">{tr('memoryScore')}: {(result.score * 100).toFixed(0)}%</span>
                <span className="text-xs text-slate-500">{result.sourceLanguage?.toUpperCase() ?? '—'} → {result.targetLanguage?.toUpperCase() ?? '—'}</span>
                {result.document && (
                  <Link className="ms-auto inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline" href={`/${locale}/documents/${result.document.id}`}>
                    {result.document.title || tr('memoryOpenDocument')} <ExternalLink size={12} />
                  </Link>
                )}
              </div>
              <p dir={pageDirection(result.sourceLanguage)} className="text-slate-500">{result.sourceText}</p>
              <p dir={pageDirection(result.targetLanguage)} className="mt-1 font-semibold">{result.translatedText}</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span>{tr('memoryProviderModel')}: {result.provider ?? '—'} / {result.model ?? '—'}</span>
                <span>{tr('memoryTranslator')}: {result.translator ?? '—'}</span>
                <span>{tr('quality')}: {result.qualityScore.toFixed(1)}</span>
                <span>{tr('memoryReuse')}: {result.reuseCount}</span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="card mb-6 p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">{tr('memoryBrowse')}</h2>
          <span className="chip"><RotateCcw size={12} className="me-1 inline" />{entries?.total ?? 0} {tr('memoryEligible')}</span>
        </div>
        <form
          className="mb-4 grid gap-3 md:grid-cols-[1fr_140px_140px_150px_auto]"
          onSubmit={(event) => { event.preventDefault(); setFilters((current) => ({ ...current, search: browseText, page: 1 })); }}
        >
          <input className="input" aria-label={tr('search')} placeholder={tr('search')} value={browseText} onChange={(event) => setBrowseText(event.target.value)} />
          <select className="input" aria-label={tr('memorySourceLanguage')} value={filters.sourceLanguage} onChange={(event) => setFilters((current) => ({ ...current, sourceLanguage: event.target.value, page: 1 }))}>
            {sources.map((code) => <option key={code} value={code}>{code.toUpperCase()}</option>)}
          </select>
          <select className="input" aria-label={tr('memoryTargetLanguage')} value={filters.targetLanguage} onChange={(event) => setFilters((current) => ({ ...current, targetLanguage: event.target.value, page: 1 }))}>
            {targets.map((code) => <option key={code} value={code}>{code.toUpperCase()}</option>)}
          </select>
          <select className="input" aria-label={tr('memorySort')} value={filters.sort} onChange={(event) => setFilters((current) => ({ ...current, sort: event.target.value, page: 1 }))}>
            <option value="recent">{tr('memorySortRecent')}</option>
            <option value="reuse">{tr('memorySortReuse')}</option>
            <option value="quality">{tr('memorySortQuality')}</option>
          </select>
          <button className="btn-secondary" type="submit"><Search size={15} /> {tr('search')}</button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-start text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="p-2 text-start font-semibold">{tr('segments')}</th>
                <th className="p-2 text-start font-semibold">{tr('approved')}</th>
                <th className="p-2 text-start font-semibold">{tr('memoryPairs')}</th>
                <th className="p-2 text-start font-semibold">{tr('document')}</th>
                <th className="p-2 text-start font-semibold">{tr('memoryProviderModel')}</th>
                <th className="p-2 text-start font-semibold">{tr('quality')}</th>
                <th className="p-2 text-start font-semibold">{tr('memoryReuse')}</th>
                <th className="p-2 text-start font-semibold">{tr('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {entriesLoading ? (
                <tr><td className="p-4 text-center text-slate-500" colSpan={8}>{tr('memoryLoading')}</td></tr>
              ) : entries?.items.length ? entries.items.map((entry) => (
                <tr key={entry.id} className="border-t border-slate-100 align-top">
                  <td className="max-w-[260px] truncate p-2 text-slate-600" title={entry.sourceText} dir={pageDirection(entry.sourceLanguage)}>{entry.sourceText}</td>
                  <td className="max-w-[260px] truncate p-2 font-semibold text-slate-800" title={entry.translatedText} dir={pageDirection(entry.targetLanguage)}>{entry.translatedText}</td>
                  <td className="p-2 text-slate-600">{entry.sourceLanguage?.toUpperCase() ?? '—'} → {entry.targetLanguage?.toUpperCase() ?? '—'}</td>
                  <td className="p-2">
                    {entry.document ? (
                      <Link className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline" href={`/${locale}/documents/${entry.document.id}`}>
                        <span className="max-w-[150px] truncate">{entry.document.title || entry.document.id}</span> <ExternalLink size={11} />
                      </Link>
                    ) : '—'}
                    <div className="mt-1 text-slate-400">{formatDate(entry.createdAt)}</div>
                  </td>
                  <td className="p-2 text-slate-600">
                    <div>{entry.provider ?? '—'} / {entry.model ?? '—'}</div>
                    <div className="text-slate-400">{tr('memoryTranslator')}: {entry.translator ?? '—'}</div>
                  </td>
                  <td className="p-2">{entry.qualityScore.toFixed(1)}</td>
                  <td className="p-2">{entry.reuseCount}</td>
                  <td className="p-2">
                    <button className="font-semibold text-brand-600 hover:underline" type="button" onClick={() => void searchWithEntry(entry)}>{tr('memoryTrySearch')}</button>
                  </td>
                </tr>
              )) : (
                <tr><td className="p-4 text-center text-slate-500" colSpan={8}>{tr('memoryNoEntries')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>{tr('page')} {entries?.page ?? 1} / {totalPages}</span>
          <div className="flex gap-2">
            <button className="btn-secondary text-xs" type="button" disabled={(entries?.page ?? 1) <= 1} onClick={() => setFilters((current) => ({ ...current, page: Math.max(1, current.page - 1) }))}>{tr('previous')}</button>
            <button className="btn-secondary text-xs" type="button" disabled={(entries?.page ?? 1) >= totalPages} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>{tr('next')}</button>
          </div>
        </div>
      </section>

      <section className="card p-6">
        <h2 className="mb-4 text-lg font-bold">{tr('memorySortReuse')}</h2>
        {data?.top.length ? data.top.map((entry) => (
          <div key={entry.id} className="flex flex-wrap items-center gap-3 border-b border-slate-100 py-3 text-sm last:border-0">
            <RotateCcw size={14} className="shrink-0 text-brand-500" />
            <div className="min-w-[200px] flex-1">
              <div className="truncate text-slate-600" dir={pageDirection(entry.sourceLanguage)} title={entry.sourceText}>{entry.sourceText}</div>
              <div className="truncate font-semibold" dir={pageDirection(entry.targetLanguage)} title={entry.translatedText}>{entry.translatedText}</div>
            </div>
            <span className="text-xs text-slate-500">{entry.sourceLanguage?.toUpperCase() ?? '—'} → {entry.targetLanguage?.toUpperCase() ?? '—'}</span>
            <span className="chip">{entry.reuseCount}</span>
            <button className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline" type="button" onClick={() => void searchWithEntry(entry)}>
              <RefreshCw size={12} /> {tr('memoryTrySearch')}
            </button>
          </div>
        )) : <p className="text-sm text-slate-500">{tr('emptyState')}</p>}
      </section>
    </div>
  );
}
