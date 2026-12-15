import { AdminView } from '../../../components/AdminView';
import type { Locale } from '../../../lib/i18n';

export const dynamic = 'force-dynamic';

export default async function AdminPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <AdminView locale={locale as Locale} />;
}
