import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DirectionSync } from '../../components/DirectionSync';
import { Header } from '../../components/Header';
import { ToastProvider } from '../../components/ToastProvider';
import { isLocale, locales, t, type Locale } from '../../lib/i18n';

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
      <DirectionSync locale={lang} />
      <Header locale={lang} />
      <main className="min-h-[calc(100vh-72px)]">{children}</main>
      <footer className="border-t border-gold-500/25 bg-navy-950 text-white/70">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs">
          <div className="font-extrabold text-white">{t(lang, 'brand')}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Link href={`/${lang}`} className="transition hover:text-gold-200">{t(lang, 'home')}</Link>
            <Link href={`/${lang}/library`} className="transition hover:text-gold-200">{t(lang, 'library')}</Link>
            <Link href={`/${lang}/upload`} className="transition hover:text-gold-200">{t(lang, 'upload')}</Link>
          </div>
          <p className="text-white/50">© {new Date().getFullYear()} {t(lang, 'brand')}</p>
        </div>
      </footer>
    </ToastProvider>
  );
}
