import { DocumentView } from '../../../../components/DocumentView';
import type { Locale } from '../../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function DocumentPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return <DocumentView locale={locale as Locale} id={id} />;
}
