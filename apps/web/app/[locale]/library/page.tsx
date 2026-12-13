import { endpoints } from '../../../lib/api';
import { t, type Locale } from '../../../lib/i18n';
import { LibraryBrowser } from '../../../components/LibraryBrowser';

export const dynamic = 'force-dynamic';

type SearchParams = { q?: string; language?: string; category?: string };

export default async function LibraryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ locale: localeParam }, query] = await Promise.all([params, searchParams]);
  const locale = localeParam as Locale;
  const initialQuery = typeof query.q === 'string' ? query.q : '';
  const initialLanguage = typeof query.language === 'string' ? query.language : '';
  const initialCategory = typeof query.category === 'string' ? query.category : '';
  const paramsString = new URLSearchParams({ q: initialQuery, pageSize: '40' });
  if (initialLanguage) paramsString.set('translatedLanguage', initialLanguage);
  if (initialCategory) paramsString.set('category', initialCategory);
  const [result, languages, categories] = await Promise.all([
    endpoints.library(paramsString.toString()).catch(() => ({ items: [], total: 0 })),
    endpoints.languages().catch(() => []),
    endpoints.categories().catch(() => []),
  ]);
  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <h1 className="mb-7 text-3xl font-bold text-navy-900">{t(locale, 'library')}</h1>
      <LibraryBrowser
        locale={locale}
        initial={result.items}
        languages={languages}
        categories={categories}
        initialQuery={initialQuery}
        initialLanguage={initialLanguage}
        initialCategory={initialCategory}
      />
    </div>
  );
}
