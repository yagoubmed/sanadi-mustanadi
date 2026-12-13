import { ReaderView } from '../../../../../components/ReaderView';
import { endpoints } from '../../../../../lib/api';
import type { Locale } from '../../../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function ReaderPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ language?: string }>;
}) {
  const { locale, id } = await params;
  const { language } = await searchParams;
  const document = await endpoints.document(id).catch(() => null);
  const isLatexDocument = Boolean(document && /\.(tex|zip)$/i.test(document.originalFilename));
  return <ReaderView locale={locale as Locale} id={id} initialLanguage={language ?? ''} isLatexDocument={isLatexDocument} />;
}
