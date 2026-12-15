import { notFound } from 'next/navigation';
import { Header } from '../../components/Header';
import { ToastProvider } from '../../components/ToastProvider';
import { isLocale, locales, type Locale } from '../../lib/i18n';

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const lang = locale as Locale;
  return (
    <ToastProvider>
      <Header locale={lang} />
      <main className="min-h-[calc(100vh-65px)]">{children}</main>
      <footer className="border-t border-navy-900 bg-navy-950 py-8 text-center text-xs text-white/50">
        © {new Date().getFullYear()} سندي مستندي — Read in Your Language. Understand the World.
      </footer>
    </ToastProvider>
  );
}
