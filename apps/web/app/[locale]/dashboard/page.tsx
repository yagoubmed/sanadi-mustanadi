import { DashboardView } from '../../../components/DashboardView';
import type { Locale } from '../../../lib/i18n';

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <DashboardView locale={locale as Locale} />;
}
