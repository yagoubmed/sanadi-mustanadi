import { ManualTranslationView } from '../../../../../components/ManualTranslationView';
import type { Locale } from '../../../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function ManualTranslationPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ language?: string }>;
}) {
  const { locale, id } = await params;
  const { language } = await searchParams;
  return <ManualTranslationView locale={locale as Locale} id={id} initialLanguage={language ?? ''} />;
}
