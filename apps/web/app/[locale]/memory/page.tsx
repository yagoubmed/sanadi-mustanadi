import { MemoryView } from '../../../components/MemoryView';
import type { Locale } from '../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function MemoryPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <MemoryView locale={locale as Locale} />;
}
