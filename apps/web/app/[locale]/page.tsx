import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowUpRight, BookOpen, Languages, Library, Sparkles, Upload, Users } from 'lucide-react';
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

// Animated books & translation background (deeper palette, faster drift).
const FLOATING_BOOKS = [
  { top: '8%', start: '36%', size: 34, delay: '0s', duration: '4.5s', rotate: -14 },
  { top: '70%', start: '40%', size: 26, delay: '0.9s', duration: '5.2s', rotate: 12 },
  { top: '28%', start: '91%', size: 30, delay: '1.3s', duration: '4.8s', rotate: -8 },
  { top: '82%', start: '20%', size: 22, delay: '0.5s', duration: '5.6s', rotate: 16 },
];

const TRANSLATION_TOKENS = [
  { text: 'أ ⇄ A', top: '10%', start: '4%', delay: '0s', duration: '5s' },
  { text: 'عربي → English', top: '72%', start: '5%', delay: '0.8s', duration: '5.8s' },
  { text: 'Books · كتب', top: '14%', start: '74%', delay: '0.4s', duration: '5.4s' },
  { text: 'ترجمة ⇄ Translate', top: '80%', start: '68%', delay: '1.1s', duration: '6s' },
  { text: 'Français · عربي', top: '42%', start: '88%', delay: '0.6s', duration: '6.4s' },
  { text: 'معرفة · Knowledge', top: '48%', start: '1%', delay: '1.4s', duration: '5.5s' },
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

  const stats = [
    { icon: Languages, value: '11+', label: tr('heroStatLanguages') },
    { icon: Sparkles, value: 'AI', label: tr('heroStatAi') },
    { icon: Users, value: 'TM', label: tr('heroStatMemory') },
    { icon: BookOpen, value: 'PDF', label: tr('heroStatDownloads') },
  ];

  return (
    <div>
      <section className="hero-frame relative overflow-hidden border-b border-gold-500/20 bg-navy-950 text-white">
        <div className="hero-glow-pulse absolute inset-0 bg-hero-glow opacity-80" />
        <div
          className="hero-grid-drift absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,.4) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />
        {/* Deeper animated book & translation background */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="hero-shelf absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-gold-600/25 via-gold-500/10 to-transparent" />
          {FLOATING_BOOKS.map((book, index) => (
            <span
              key={index}
              className="hero-float absolute text-gold-300/55"
              style={{
                top: book.top,
                insetInlineStart: book.start,
                animationDelay: book.delay,
                animationDuration: book.duration,
                '--hero-rotate': `${book.rotate}deg`,
              } as CSSProperties}
            >
              <BookOpen size={book.size} strokeWidth={1.5} />
            </span>
          ))}
          {TRANSLATION_TOKENS.map((token) => (
            <span
              key={token.text}
              className="hero-token absolute rounded-full border border-gold-400/40 bg-navy-900/65 px-3 py-1 text-[11px] font-semibold tracking-wide text-gold-200/75 shadow-[0_4px_18px_rgba(6,19,36,0.45)] backdrop-blur-[2px]"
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
        <div className="hero-sweep pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-7xl gap-4 px-4 py-5 md:grid-cols-[1.25fr_0.75fr] md:items-center md:gap-5 md:py-6">
          <div className="max-w-xl">
            <p className="section-kicker hero-rise !mb-1 !text-gold-300" style={{ animationDelay: '0.05s' }}>{tr('heroEyebrow')}</p>
            <h1 className="hero-rise mt-1 text-xl font-extrabold leading-[1.2] tracking-tight md:text-3xl" style={{ animationDelay: '0.15s' }}>
              {tr('heroTitle')}
            </h1>
            <p className="hero-rise mt-2 max-w-lg text-[11px] leading-5 text-white/70 md:text-[13px] md:leading-6" style={{ animationDelay: '0.25s' }}>
              {tr('heroText')}
            </p>
            <div className="hero-rise mt-3.5 flex flex-wrap gap-2" style={{ animationDelay: '0.35s' }}>
              <Link href={`/${locale}/library`} className="btn-gold !px-3 !py-1.5 !text-[11px]">
                <Library size={14} /> {tr('explore')} <ArrowUpRight size={13} />
              </Link>
              <Link
                href={`/${locale}/upload`}
                className="btn-secondary !border-white/25 !bg-white/5 !px-3 !py-1.5 !text-[11px] !text-white hover:!border-gold-300/50 hover:!bg-white/10"
              >
                <Upload size={14} /> {tr('startNow')}
              </Link>
            </div>
            <p className="hero-rise mt-3 flex items-center gap-2 text-[10px] text-white/55" style={{ animationDelay: '0.45s' }}>
              <span className="h-px w-6 bg-gold-400/60" />
              {tr('tagline')}
            </p>
          </div>

          <div className="hero-rise relative mx-auto w-full max-w-[280px] md:ms-auto md:max-w-[300px]" style={{ animationDelay: '0.3s' }}>
            <div className="hero-glow-pulse absolute -inset-3 rounded-[1.25rem] bg-gradient-to-tr from-brand-500/15 to-gold-500/15 blur-xl" />
            <div className="relative grid grid-cols-2 gap-1.5">
              {stats.map(({ icon: Icon, value, label }, index) => (
                <div
                  key={label}
                  className="hero-float-tile"
                  style={{ animationDelay: `${index * 0.25}s` }}
                >
                  <div
                    className={`book-frame flex h-[72px] flex-col justify-between p-2.5 transition duration-300 hover:-translate-y-0.5 ${
                      index % 2 === 0 ? 'hover:rotate-1' : 'hover:-rotate-1'
                    }`}
                  >
                    <Icon size={14} className="text-gold-300" />
                    <div>
                      <div className="text-base font-extrabold leading-none tracking-tight text-white" dir="ltr">
                        {value}
                      </div>
                      <div className="mt-0.5 text-[8px] font-semibold leading-tight text-white/65">{label}</div>
                    </div>
                    <span className="absolute bottom-2 end-2 h-3.5 w-3.5 rounded border border-white/10 bg-white/5" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <FeaturedDocuments groups={groups} locale={locale} />
    </div>
  );
}
