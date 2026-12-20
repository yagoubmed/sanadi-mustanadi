'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, BookOpen } from 'lucide-react';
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
    <section className="mx-auto max-w-7xl px-4 py-10 md:py-12">
      <div className="paper-panel p-5 sm:p-7 md:p-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-parchment-200 pb-5">
          <div>
            <p className="section-kicker">{tr('digitalLibrary')}</p>
            <h2 className="text-2xl font-extrabold tracking-tight text-navy-900 md:text-3xl">{tr('featured')}</h2>
            <p className="mt-1.5 max-w-xl text-xs leading-6 text-slate-500">{tr('featuredHint')}</p>
          </div>
          <Link href={`/${locale}/library`} className="btn-secondary !py-2 !text-xs">
            {tr('explore')} <ArrowUpRight size={14} />
          </Link>
        </div>

        {groups.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-parchment-300 bg-white/60 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gold-50 text-gold-600">
              <BookOpen size={24} />
            </span>
            <p className="text-sm text-slate-500">{tr('emptyState')}</p>
          </div>
        ) : (
          <>
            <div className="mb-6 flex flex-wrap items-center gap-2" role="tablist" aria-label={tr('featured')}>
              <button
                type="button"
                role="tab"
                aria-selected={active === 'all'}
                onClick={() => setActive('all')}
                className={`tab-pill ${active === 'all' ? 'tab-pill-active' : 'tab-pill-idle'}`}
              >
                {tr('allCategories')}
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${active === 'all' ? 'bg-white/15' : 'bg-parchment-100 text-slate-500'}`}>
                  {groups.reduce((sum, group) => sum + group.docs.length, 0)}
                </span>
              </button>
              {groups.map((group) => (
                <button
                  key={group.slug}
                  type="button"
                  role="tab"
                  aria-selected={active === group.slug}
                  onClick={() => setActive(group.slug)}
                  className={`tab-pill ${active === group.slug ? 'tab-pill-active' : 'tab-pill-idle'}`}
                >
                  {group.label}
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${active === group.slug ? 'bg-white/15' : 'bg-parchment-100 text-slate-500'}`}>
                    {group.docs.length}
                  </span>
                </button>
              ))}
            </div>

            {documents.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-parchment-300 bg-white/60 py-14 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gold-50 text-gold-600">
                  <BookOpen size={24} />
                </span>
                <p className="text-sm text-slate-500">{tr('emptyState')}</p>
              </div>
            ) : (
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {documents.map((doc) => <DocumentCard key={doc.id} document={doc} locale={locale} compact />)}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
