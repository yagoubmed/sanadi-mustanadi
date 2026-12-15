import { MyPurchasesView } from '../../../components/MyPurchasesView';
import type { Locale } from '../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function PurchasesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <MyPurchasesView locale={locale as Locale} />;
}
