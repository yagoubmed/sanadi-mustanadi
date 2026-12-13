'use client';

import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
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

  return (
    <div>
      <div className="card mb-2 flex flex-wrap gap-3 p-4">
        <div className="relative min-w-[240px] flex-1">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            className="input ps-10"
            placeholder={tr('searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={tr('search')}
          />
        </div>
        <select
          className="input max-w-[200px]"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          aria-label={tr('languages')}
        >
          <option value="">{tr('languages')}</option>
          {languages.map((l) => <option key={l.code} value={l.code}>{locale === 'ar' ? l.nameAr : l.nameEn}</option>)}
        </select>
        <select
          className="input max-w-[200px]"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label={tr('category')}
        >
          <option value="">{tr('category')}</option>
          {categories.map((c) => <option key={c.slug} value={c.slug}>{locale === 'ar' ? c.nameAr : c.nameEn}</option>)}
        </select>
      </div>
      <p className="mb-5 text-xs text-slate-500">{tr('filterLanguageHelp')}</p>
      {loading && <p className="mb-4 text-sm text-slate-500">{tr('loading')}</p>}
      {failed && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{tr('error')}</p>}
      {!loading && !failed && items.length === 0 ? (
        <div className="card p-12 text-center text-sm text-slate-500">{tr('emptyState')}</div>
      ) : (
        <>
          {!loading && <p className="mb-4 text-xs text-slate-500">{tr('total')}: {total}</p>}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {items.map((doc) => <DocumentCard key={doc.id} document={doc} locale={locale} />)}
          </div>
        </>
      )}
    </div>
  );
}
