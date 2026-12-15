import { PublicationView } from '../../../../components/PublicationView';
import type { Locale } from '../../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function PublicationPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  return <PublicationView locale={locale as Locale} id={id} />;
}
