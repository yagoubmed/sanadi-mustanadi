'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowUpRight, BookOpen, Download, Globe2, Star } from 'lucide-react';
import { api, getToken, type DocumentDto } from '../lib/api';
import type { Locale } from '../lib/i18n';
import { t } from '../lib/i18n';

export function DocumentCard({ document, locale, compact = false }: { document: DocumentDto; locale: Locale; compact?: boolean }) {
  const [bookmarked, setBookmarked] = useState(Boolean(document.bookmarkedByMe));
  const [bookmarkCount, setBookmarkCount] = useState<number>(document.bookmarkCount ?? 0);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [canBookmark, setCanBookmark] = useState(false);
  type EditionEntry = {
    code: string;
    label: string;
    publication?: NonNullable<DocumentDto['publications']>[number];
  };
  const name = document.title;
  const langs = document.languages?.filter((l) => l.isPublished) ?? [];
  // One chip per published edition, keyed by language. Every chip must open its
  // own publication page so free and paid editions never collapse into one. The
  // interface language edition comes first and drives the card's main link.
  const publications = [...(document.publications ?? [])].sort((a, b) => {
    const rank = (publication: EditionEntry['publication']) =>
      publication?.language?.code === locale ? 0 : publication?.isOriginal ? 1 : 2;
    return rank(a) - rank(b);
  });
  const publicationByLanguage = new Map(
    publications
      .filter((publication) => publication.language?.code)
      .map((publication) => [publication.language!.code, publication]),
  );

  const labelFor = (ar: string, en: string, fr?: string) =>
    locale === 'ar' ? ar : locale === 'fr' ? (fr || en) : en;
  const entries: EditionEntry[] = [];
  const seen = new Set<string>();
  const addEntry = (code: string, ar: string, en: string, fr?: string) => {
    if (!code || seen.has(code)) return;
    seen.add(code);
    entries.push({ code, label: labelFor(ar, en, fr), publication: publicationByLanguage.get(code) });
  };
  for (const publication of publications) {
    if (publication.language) {
      addEntry(publication.language.code, publication.language.nameAr, publication.language.nameEn, publication.language.nameFr);
    }
  }
  addEntry(document.originalLanguage.code, document.originalLanguage.nameAr, document.originalLanguage.nameEn, document.originalLanguage.nameFr);
  for (const lang of langs) {
    addEntry(lang.language.code, lang.language.nameAr, lang.language.nameEn, lang.language.nameFr);
  }

  const n = entries.length; // language/edition count drives text sizing
  const toggleBookmark = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canBookmark || bookmarkBusy) return;
    setBookmarkBusy(true);
    try {
      const result = await api<{ bookmarked: boolean; bookmarkCount?: number; ownDocument?: boolean }>(`/documents/${document.id}/bookmark`, { method: 'POST' });
      setBookmarked(result.bookmarked);
      if (typeof result.bookmarkCount === 'number') setBookmarkCount(result.bookmarkCount);
      else setBookmarkCount((c) => Math.max(0, c + (result.bookmarked ? 1 : -1)));
    } catch {
      // ignore (not allowed / network)
    } finally {
      setBookmarkBusy(false);
    }
  };

  const chipClass = compact
    ? `chip !leading-tight ${n <= 1 ? '!px-1.5 !py-0.5 !text-[10px]' : n <= 3 ? '!px-1.5 !py-[2px] !text-[9px]' : n <= 5 ? '!px-1 !py-[1px] !text-[8px]' : '!px-1 !py-[1px] !text-[7px]'}`
    : `chip !leading-tight ${n <= 1 ? '!px-2 !py-0.5 !text-[12px]' : n <= 3 ? '!px-2 !py-0.5 !text-[11px]' : n <= 5 ? '!px-1.5 !py-[2px] !text-[10px]' : '!px-1.5 !py-[1px] !text-[9px]'}`;
  const titleClass = compact
    ? `line-clamp-2 font-bold text-navy-900 ${n <= 2 ? 'text-sm' : n <= 4 ? 'text-xs' : 'text-[11px]'}`
    : `line-clamp-2 font-bold text-navy-900 ${n <= 2 ? 'text-base' : n <= 4 ? 'text-sm' : 'text-xs'}`;
  const metaClass = compact
    ? `mt-1 line-clamp-1 text-slate-500 ${n <= 2 ? 'text-[11px]' : 'text-[10px]'}`
    : `mt-1 line-clamp-1 text-slate-500 ${n <= 2 ? 'text-xs' : 'text-[11px]'}`;
  const langGap = compact ? (n <= 2 ? 'gap-1' : 'gap-0.5') : (n <= 3 ? 'gap-1.5' : 'gap-1');
  // A published edition is the visitor-facing surface: open the read-only PDF
  // straight from the catalog without requiring a sign-in.
  // The card's main link opens the edition matching the interface language.
  const primaryPublication = publications[0];
  const href = primaryPublication
    ? `/${locale}/publications/${primaryPublication.id}`
    : `/${locale}/documents/${document.id}`;

  return (
    <div className="card group relative flex h-full flex-col overflow-hidden transition duration-300 hover:-translate-y-1 hover:border-gold-300 hover:shadow-book">
      <Link href={href} className="block">
        <div className={`book-frame flex shrink-0 items-center justify-center ${compact ? 'h-28' : 'h-40'}`}>
          {document.coverUrl ? (
            <img
              src={document.coverUrl}
              alt={name}
              className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
              loading="lazy"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-white/80">
              <BookOpen size={compact ? 30 : 42} strokeWidth={1.5} />
              <span className="h-px w-10 bg-gold-300/70" />
            </div>
          )}
          <span className="absolute top-2 end-2 rounded-full border border-white/10 bg-navy-950/70 px-2 py-0.5 text-[9px] font-bold text-gold-200 backdrop-blur">
            {n}
          </span>
          <span className="absolute bottom-0 start-0 h-1 w-full bg-gradient-to-r from-gold-300 via-gold-500 to-brand-500" />
        </div>
      </Link>
      <div className={`flex flex-1 flex-col ${compact ? 'p-3.5' : 'p-5'}`}>
        <span className="mb-2 h-0.5 w-8 rounded-full bg-gold-400 transition-all duration-300 group-hover:w-14" />
        <Link href={href} className="block">
          <h3 className={titleClass}>{name}</h3>
          <p className={metaClass}>{document.authorName || t(locale, 'author')}</p>
        </Link>
        <div className={`flex flex-wrap content-start items-start ${langGap} ${compact ? 'mt-2.5 min-h-[2.25rem]' : 'mt-3.5 min-h-[2.5rem]'}`}>
          {entries.map(({ code, label, publication }) => {
            if (!publication) {
              return <span key={code} className={chipClass} title={label}>{label}</span>;
            }
            const paid = publication.access === 'PAID';
            return (
              <Link
                key={code}
                href={`/${locale}/publications/${publication.id}`}
                className={`${chipClass} transition ${
                  paid
                    ? '!bg-gold-50 !text-gold-700 hover:!bg-gold-100'
                    : '!bg-brand-50 !text-brand-700 hover:!bg-brand-100'
                }`}
                title={paid ? `${label} · ${t(locale, 'paidAccess')}` : label}
                aria-label={`${label}${paid ? ` · ${t(locale, 'paidAccess')}` : ''}`}
              >
                {label}
                {paid ? ` · ${t(locale, 'paidAccess')}` : ''}
              </Link>
            );
          })}
        </div>
        <div className={`mt-auto flex items-center justify-between border-t border-parchment-200 text-slate-500 ${compact ? 'pt-2.5 text-[10px]' : 'pt-3.5 text-xs'}`}>
          <span className="flex items-center gap-1"><Globe2 size={compact ? 12 : 14} /> {entries.length}</span>
          <span className="flex items-center gap-2">
            <span className="flex items-center gap-1"><Download size={compact ? 12 : 14} /> {document._count?.downloadHistory ?? 0}</span>
            <button
              type="button"
              onClick={toggleBookmark}
              disabled={!canBookmark || bookmarkBusy}
              aria-pressed={bookmarked}
              aria-label={t(locale, 'bookmarks')}
              title={t(locale, 'bookmarks')}
              className={`inline-flex items-center gap-1 rounded-md px-1 py-0.5 transition ${
                bookmarked ? 'text-gold-600' : 'text-slate-500 hover:text-gold-600'
              } ${!canBookmark ? 'cursor-default opacity-80' : ''}`}
            >
              <Star size={compact ? 12 : 14} className={bookmarked ? 'fill-current' : ''} />
              <span>{bookmarkCount}</span>
            </button>
          </span>
          <Link
            href={href}
            aria-label={t(locale, 'read')}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-navy-900 text-white transition hover:bg-gold-500 hover:text-navy-950"
          >
            <ArrowUpRight size={13} />
          </Link>
        </div>
      </div>
    </div>
  );
}
