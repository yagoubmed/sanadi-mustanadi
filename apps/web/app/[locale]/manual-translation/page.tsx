import { notFound } from 'next/navigation';
import { ManualTranslationQueueView } from '../../../components/ManualTranslationQueueView';
import { isLocale, type Locale } from '../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function ManualTranslationQueuePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <ManualTranslationQueueView locale={locale as Locale} />;
}
