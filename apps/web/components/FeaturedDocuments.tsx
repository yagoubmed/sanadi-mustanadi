'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { DocumentDto } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { DocumentCard } from './DocumentCard';

export interface FeaturedGroup {
  slug: string;
  label: string;
  docs: DocumentDto[];
}

export function FeaturedDocuments({ groups, locale }: { groups: FeaturedGroup[]; locale: Locale }) {
  const [active, setActive] = useState('all');
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  const documents = useMemo(() => {
    if (active === 'all') return groups.flatMap((group) => group.docs).slice(0, 8);
    return (groups.find((group) => group.slug === active)?.docs ?? []).slice(0, 8);
  }, [active, groups]);

  return (
    <section className="mx-auto max-w-7xl px-4 py-8">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-2xl font-bold text-navy-900">{tr('featured')}</h2>
        <Link href={`/${locale}/library`} className="text-sm font-semibold text-brand-600 hover:underline">
          {tr('explore')}
        </Link>
      </div>

      {groups.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500">{tr('emptyState')}</div>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2" role="tablist" aria-label={tr('featured')}>
            <button
              type="button"
              role="tab"
              aria-selected={active === 'all'}
              onClick={() => setActive('all')}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                active === 'all'
                  ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700'
              }`}
            >
              {tr('allCategories')}
            </button>
            {groups.map((group) => (
              <button
                key={group.slug}
                type="button"
                role="tab"
                aria-selected={active === group.slug}
                onClick={() => setActive(group.slug)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  active === group.slug
                    ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700'
                }`}
              >
                {group.label}
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${active === group.slug ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>
                  {group.docs.length}
                </span>
              </button>
            ))}
          </div>

          {documents.length === 0 ? (
            <div className="card p-10 text-center text-sm text-slate-500">{tr('emptyState')}</div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {documents.map((doc) => <DocumentCard key={doc.id} document={doc} locale={locale} compact />)}
            </div>
          )}
        </>
      )}
    </section>
  );
}
