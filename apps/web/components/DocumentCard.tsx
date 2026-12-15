import Link from 'next/link';
import { BookOpen, Download, Globe2 } from 'lucide-react';
import type { DocumentDto } from '../lib/api';
import type { Locale } from '../lib/i18n';
import { t } from '../lib/i18n';

export function DocumentCard({ document, locale, compact = false }: { document: DocumentDto; locale: Locale; compact?: boolean }) {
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
  const chipClass = compact
    ? `chip !leading-tight ${n <= 1 ? '!px-1.5 !py-0.5 !text-[10px]' : n <= 3 ? '!px-1.5 !py-[2px] !text-[9px]' : n <= 5 ? '!px-1 !py-[1px] !text-[8px]' : '!px-1 !py-[1px] !text-[7px]'}`
    : `chip !leading-tight ${n <= 1 ? '!px-2 !py-0.5 !text-[12px]' : n <= 3 ? '!px-2 !py-0.5 !text-[11px]' : n <= 5 ? '!px-1.5 !py-[2px] !text-[10px]' : '!px-1.5 !py-[1px] !text-[9px]'}`;
  const titleClass = compact
    ? `line-clamp-2 font-bold text-navy-900 ${n <= 2 ? 'text-xs' : n <= 4 ? 'text-[11px]' : 'text-[10px]'}`
    : `line-clamp-2 font-bold text-navy-900 ${n <= 2 ? 'text-sm' : n <= 4 ? 'text-[13px]' : 'text-xs'}`;
  const metaClass = compact
    ? `mt-1 line-clamp-1 text-slate-500 ${n <= 2 ? 'text-[10px]' : 'text-[9px]'}`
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
    <div className="card group flex h-full flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-lg">
      <Link href={href} className="block">
        <div className={`flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br from-navy-800 to-navy-950 text-white ${compact ? 'h-16' : 'h-28'}`}>
          {document.coverUrl ? (
            <img
              src={document.coverUrl}
              alt={name}
              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
              loading="lazy"
            />
          ) : (
            <BookOpen size={compact ? 24 : 34} className="opacity-80" />
          )}
        </div>
      </Link>
      <div className={`flex flex-1 flex-col ${compact ? 'p-2.5' : 'p-4'}`}>
        <Link href={href} className="block">
          <h3 className={titleClass}>{name}</h3>
          <p className={metaClass}>{document.authorName || t(locale, 'author')}</p>
        </Link>
        <div className={`flex flex-wrap content-start items-start ${langGap} ${compact ? 'mt-2 min-h-[2.25rem]' : 'mt-3 min-h-[2.5rem]'}`}>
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
                    ? '!bg-amber-50 !text-amber-800 hover:!bg-amber-100'
                    : 'hover:bg-brand-50 hover:text-brand-700'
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
        <div className={`mt-auto flex items-center justify-between border-t border-slate-100 text-slate-500 ${compact ? 'pt-2 text-[10px]' : 'pt-3 text-xs'}`}>
          <span className="flex items-center gap-1"><Globe2 size={compact ? 11 : 13} /> {entries.length}</span>
          <span className="flex items-center gap-1"><Download size={compact ? 11 : 13} /> {document._count?.downloadHistory ?? 0}</span>
        </div>
      </div>
    </div>
  );
}
