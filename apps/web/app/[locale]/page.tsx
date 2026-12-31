import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowUpRight, BookOpen, Library, Upload } from 'lucide-react';
import { endpoints, type DocumentDto } from '../../lib/api';
import { t, type Locale } from '../../lib/i18n';
import { FeaturedDocuments } from '../../components/FeaturedDocuments';

export const dynamic = 'force-dynamic';

type Category = { slug: string; nameAr: string; nameEn: string };

// Friendly group labels: journals and articles share a shelf in the library.
const GROUP_LABELS: Record<string, { ar: string; en: string; fr: string }> = {
  'scientific-articles': { ar: 'المجلات والمقالات العلمية', en: 'Scientific Journals & Articles', fr: 'Revues et articles scientifiques' },
  'research-papers': { ar: 'الأوراق البحثية', en: 'Research Papers', fr: 'Articles de recherche' },
  books: { ar: 'الكتب', en: 'Books', fr: 'Livres' },
  theses: { ar: 'الرسائل الجامعية', en: 'Academic Theses', fr: 'Thèses académiques' },
  educational: { ar: 'المواد التعليمية', en: 'Educational Resources', fr: 'Ressources pédagogiques' },
  'technical-docs': { ar: 'الوثائق التقنية', en: 'Technical Documentation', fr: 'Documentation technique' },
  reports: { ar: 'التقارير', en: 'Reports', fr: 'Rapports' },
  manuals: { ar: 'الأدلة', en: 'Manuals', fr: 'Manuels' },
  other: { ar: 'وثائق أخرى', en: 'Other Documents', fr: 'Autres documents' },
};

function groupLabel(category: Category | undefined, slug: string, locale: Locale): string {
  const friendly = GROUP_LABELS[slug];
  if (friendly) return friendly[locale];
  if (category) return locale === 'ar' ? category.nameAr : category.nameEn;
  return slug;
}

// Decorative floating language / translation tokens used as the hero background.
const TRANSLATION_TOKENS = [
  { text: 'أ ⇄ A', top: '12%', start: '6%', delay: '0s', duration: '11s' },
  { text: 'عربي → English', top: '68%', start: '8%', delay: '1.6s', duration: '13s' },
  { text: 'Books · كتب', top: '18%', start: '74%', delay: '0.8s', duration: '12s' },
  { text: 'ترجمة ⇄ Translate', top: '76%', start: '70%', delay: '2.2s', duration: '14s' },
  { text: 'Français · عربي', top: '44%', start: '88%', delay: '1.2s', duration: '15s' },
  { text: 'معرفة · Knowledge', top: '46%', start: '2%', delay: '2.8s', duration: '12.5s' },
];

const FLOATING_BOOKS = [
  { top: '8%', start: '38%', size: 34, delay: '0.4s', duration: '10s', rotate: -14 },
  { top: '72%', start: '42%', size: 26, delay: '1.9s', duration: '12s', rotate: 12 },
  { top: '30%', start: '92%', size: 30, delay: '2.6s', duration: '11s', rotate: -8 },
  { top: '84%', start: '22%', size: 22, delay: '0.9s', duration: '13s', rotate: 16 },
];

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: localeParam } = await params;
  const locale = localeParam as Locale;
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);
  const [library, categories] = await Promise.all([
    endpoints.library('pageSize=50').catch(() => ({ items: [] as DocumentDto[], total: 0 })),
    endpoints.categories().catch(() => [] as Category[]),
  ]);

  const grouped = new Map<string, DocumentDto[]>();
  for (const doc of library.items) {
    const slug = doc.category?.slug ?? 'other';
    const bucket = grouped.get(slug) ?? [];
    bucket.push(doc);
    grouped.set(slug, bucket);
  }
  const groups = [...grouped.entries()].map(([slug, docs]) => ({
    slug,
    docs,
    label: groupLabel(categories.find((category) => category.slug === slug), slug, locale),
  }));

  return (
    <div>
      <section className="hero-frame relative overflow-hidden border-b border-gold-500/20 bg-navy-950 text-white">
        <div className="absolute inset-0 bg-hero-glow opacity-80" />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,.4) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />

        {/* Animated book & translation background */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="hero-shelf absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-gold-500/10 to-transparent" />
          {FLOATING_BOOKS.map((book, index) => (
            <span
              key={index}
              className="hero-float absolute text-gold-300/25"
              style={{
                top: book.top,
                insetInlineStart: book.start,
                animationDelay: book.delay,
                animationDuration: book.duration,
                '--hero-rotate': `${book.rotate}deg`,
              } as CSSProperties}
            >
              <BookOpen size={book.size} strokeWidth={1.4} />
            </span>
          ))}
          {TRANSLATION_TOKENS.map((token) => (
            <span
              key={token.text}
              className="hero-token absolute rounded-full border border-gold-300/20 bg-white/[0.04] px-3 py-1 text-[11px] font-semibold tracking-wide text-gold-200/45 backdrop-blur-[2px]"
              style={{
                top: token.top,
                insetInlineStart: token.start,
                animationDelay: token.delay,
                animationDuration: token.duration,
              }}
            >
              {token.text}
            </span>
          ))}
        </div>

        <div className="relative mx-auto flex max-w-7xl flex-col items-center px-4 py-16 text-center md:py-24">
          <h1 className="hero-rise max-w-3xl text-3xl font-extrabold leading-[1.2] tracking-tight text-white md:text-5xl">
            {tr('heroTitle')}
          </h1>
          <span className="hero-line mt-5 h-[2px] w-24 rounded-full bg-gradient-to-r from-transparent via-gold-400 to-transparent" />
          <div className="hero-rise mt-7 flex flex-wrap justify-center gap-3">
            <Link href={`/${locale}/library`} className="btn-gold !px-4 !py-2.5 !text-sm">
              <Library size={16} /> {tr('explore')} <ArrowUpRight size={14} />
            </Link>
            <Link
              href={`/${locale}/upload`}
              className="btn-secondary !border-white/25 !bg-white/5 !px-4 !py-2.5 !text-sm !text-white hover:!border-gold-300/50 hover:!bg-white/10"
            >
              <Upload size={16} /> {tr('startNow')}
            </Link>
          </div>
        </div>
      </section>

      <FeaturedDocuments groups={groups} locale={locale} />
    </div>
  );
}
