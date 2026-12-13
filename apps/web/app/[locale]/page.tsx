import Link from 'next/link';
import { ArrowRight, BookOpen, Languages, Sparkles, Users } from 'lucide-react';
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
      <section className="relative overflow-hidden border-b border-white/10 bg-navy-950 text-white">
        <div className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(circle at 20% 20%, #0E9C93 0, transparent 45%), radial-gradient(circle at 80% 70%, #1B4377 0, transparent 45%)' }} />
        <div className="relative mx-auto grid max-w-7xl gap-4 px-4 py-5 md:grid-cols-[1.6fr_1fr] md:items-center md:py-6">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-brand-400">{tr('tagline')}</p>
            <h1 className="text-2xl font-bold leading-tight md:text-3xl">{tr('heroTitle')}</h1>
            <p className="mt-2 max-w-xl text-xs leading-6 text-white/70">{tr('heroText')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/${locale}/library`} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-2 text-[11px] font-bold text-white hover:bg-brand-600">
                {tr('explore')} <ArrowRight size={12} />
              </Link>
              <Link href={`/${locale}/upload`} className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 px-3 py-2 text-[11px] font-bold text-white hover:bg-white/10">
                {tr('startNow')}
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {[
              { icon: Languages, value: '11+', label: locale === 'ar' ? 'لغة مدعومة' : 'Supported languages' },
              { icon: Sparkles, value: 'AI', label: locale === 'ar' ? 'ترجمة ذكية' : 'Smart translation' },
              { icon: Users, value: 'TM', label: locale === 'ar' ? 'ذاكرة ترجمة' : 'Translation memory' },
              { icon: BookOpen, value: 'PDF', label: locale === 'ar' ? 'تنزيل المستندات' : 'Document downloads' },
            ].map(({ icon: Icon, value, label }) => (
              <div key={label} className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 p-2 backdrop-blur">
                <Icon className="shrink-0 text-brand-500" size={15} />
                <div><div className="text-sm font-bold leading-tight">{value}</div><div className="text-[9px] text-white/60">{label}</div></div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <FeaturedDocuments groups={groups} locale={locale} />
    </div>
  );
}
