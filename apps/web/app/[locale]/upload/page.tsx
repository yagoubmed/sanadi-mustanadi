import { endpoints } from '../../../lib/api';
import { UploadView } from '../../../components/UploadView';
import type { Locale } from '../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function UploadPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: localeParam } = await params;
  const [languages, categories, providers] = await Promise.all([
    endpoints.languages().catch(() => []),
    endpoints.categories().catch(() => []),
    endpoints.aiProviders().catch(() => []),
  ]);
  return <UploadView locale={localeParam as Locale} languages={languages} categories={categories} providers={providers} />;
}
