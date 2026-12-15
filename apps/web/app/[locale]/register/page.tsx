import { AuthForm } from '../../../components/AuthForm';
import type { Locale } from '../../../lib/i18n';

export default async function RegisterPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <AuthForm locale={locale as Locale} mode="register" />;
}
