import { BalanceView } from '../../../components/BalanceView';
import type { Locale } from '../../../lib/i18n';

export default async function BalancePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <BalanceView locale={locale as Locale} />;
}
