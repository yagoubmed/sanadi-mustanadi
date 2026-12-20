import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BookOpen } from 'lucide-react';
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
      <Header locale={lang} />
      <main className="min-h-[calc(100vh-72px)]">{children}</main>
      <footer className="border-t border-gold-500/25 bg-navy-950 text-white/70">
        <div className="mx-auto grid max-w-7xl gap-7 px-4 py-9 sm:grid-cols-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-gold-300 to-gold-600 text-navy-950">
              <BookOpen size={20} strokeWidth={2.2} />
            </span>
            <div>
              <div className="font-extrabold text-white">{t(lang, 'brand')}</div>
              <p className="mt-1 max-w-xs text-xs leading-6 text-white/55">{t(lang, 'tagline')}</p>
            </div>
          </div>
          <div>
            <h2 className="mb-3 text-[11px] font-bold uppercase tracking-[0.16em] text-gold-300">
              {t(lang, 'digitalLibrary')}
            </h2>
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
              <Link href={`/${lang}`} className="transition hover:text-gold-200">{t(lang, 'home')}</Link>
              <Link href={`/${lang}/library`} className="transition hover:text-gold-200">{t(lang, 'library')}</Link>
              <Link href={`/${lang}/upload`} className="transition hover:text-gold-200">{t(lang, 'upload')}</Link>
            </div>
          </div>
          <div className="text-xs sm:text-end">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-300">{t(lang, 'brand')}</h2>
            <p className="mt-3 text-white/50">© {new Date().getFullYear()} {t(lang, 'brand')}</p>
          </div>
        </div>
      </footer>
    </ToastProvider>
  );
}
