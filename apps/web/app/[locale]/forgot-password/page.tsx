import { Suspense } from 'react';
import { PasswordRecoveryForm } from '../../../components/PasswordRecoveryForm';
import type { Locale } from '../../../lib/i18n';

export default async function ForgotPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return (
    <Suspense fallback={null}>
      <PasswordRecoveryForm locale={locale as Locale} mode="forgot" />
    </Suspense>
  );
}
