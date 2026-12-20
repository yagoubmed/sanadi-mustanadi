'use client';

import { useEffect, useState } from 'react';
import { BookOpen, Library, Search, SlidersHorizontal, X } from 'lucide-react';
import { endpoints, type DocumentDto } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { DocumentCard } from './DocumentCard';

export function LibraryBrowser({ locale, initial, languages, categories, initialQuery = '', initialLanguage = '', initialCategory = '' }: {
  locale: Locale;
  initial: DocumentDto[];
  languages: { code: string; nameAr: string; nameEn: string }[];
  categories: { slug: string; nameAr: string; nameEn: string }[];
  initialQuery?: string;
  initialLanguage?: string;
  initialCategory?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [language, setLanguage] = useState(initialLanguage);
  const [category, setCategory] = useState(initialCategory);
  const [items, setItems] = useState(initial);
  const [total, setTotal] = useState(initial.length);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  useEffect(() => {
    const controller = new AbortController();
    // Debounce typing and abort superseded requests so a slower old response
    // cannot replace the results for the current filters.
    const timer = setTimeout(async () => {
      setLoading(true);
      const params = new URLSearchParams({ q: query.trim(), pageSize: '40' });
      if (language) params.set('translatedLanguage', language);
      if (category) params.set('category', category);
      try {
        const result = await endpoints.library(params.toString(), controller.signal);
        if (controller.signal.aborted) return;
        setItems(result.items);
        setTotal(result.total);
        setFailed(false);
      } catch {
        if (controller.signal.aborted) return;
        setItems([]);
        setTotal(0);
        setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, language, category]);

  const hasFilters = Boolean(query || language || category);
  const clearFilters = () => { setQuery(''); setLanguage(''); setCategory(''); };

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-parchment-200 pb-5">
        <div>
          <p className="section-kicker">{tr('digitalLibrary')}</p>
          <h1 className="text-2xl font-extrabold tracking-tight text-navy-900 md:text-3xl">{tr('library')}</h1>
          <p className="mt-1.5 max-w-2xl text-xs leading-6 text-slate-500">{tr('librarySubheading')}</p>
        </div>
        <span className="chip !bg-gold-50 !text-gold-700">
          <Library size={13} className="me-1.5" /> {tr('total')}: {total}
        </span>
      </div>

      <div className="paper-panel mb-6 p-4 sm:p-5">
        <div className="mb-3 flex items-center gap-2 text-xs font-bold text-navy-800">
          <SlidersHorizontal size={15} className="text-gold-600" /> {tr('search')}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1">
            <label className="label !mb-1 !text-[11px] text-slate-500">{tr('searchPlaceholder')}</label>
            <div className="relative">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-gold-600" size={16} />
              <input
                className="input ps-10"
                placeholder={tr('searchPlaceholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={tr('search')}
              />
            </div>
          </div>
          <div className="w-full sm:w-52">
            <label className="label !mb-1 !text-[11px] text-slate-500">{tr('languages')}</label>
            <select
              className="input"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              aria-label={tr('languages')}
            >
              <option value="">{tr('languages')}</option>
              {languages.map((l) => <option key={l.code} value={l.code}>{locale === 'ar' ? l.nameAr : l.nameEn}</option>)}
            </select>
          </div>
          <div className="w-full sm:w-52">
            <label className="label !mb-1 !text-[11px] text-slate-500">{tr('category')}</label>
            <select
              className="input"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label={tr('category')}
            >
              <option value="">{tr('category')}</option>
              {categories.map((c) => <option key={c.slug} value={c.slug}>{locale === 'ar' ? c.nameAr : c.nameEn}</option>)}
            </select>
          </div>
          {hasFilters && (
            <button type="button" onClick={clearFilters} className="btn-secondary !py-2.5 !text-xs">
              <X size={14} /> {tr('clearFilters')}
            </button>
          )}
        </div>
        <p className="mt-3 text-[11px] text-slate-500">{tr('filterLanguageHelp')}</p>
      </div>

      {loading && (
        <div className="mb-4 flex items-center gap-2 text-sm text-slate-500">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-gold-300 border-t-navy-800" />
          {tr('loading')}
        </div>
      )}
      {failed && <p className="mb-4 rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">{tr('error')}</p>}
      {!loading && !failed && items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-parchment-300 bg-white/60 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gold-50 text-gold-600">
            <BookOpen size={24} />
          </span>
          <p className="text-sm text-slate-500">{tr('emptyState')}</p>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((doc) => <DocumentCard key={doc.id} document={doc} locale={locale} />)}
        </div>
      )}
    </div>
  );
}
