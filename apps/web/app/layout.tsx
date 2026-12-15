import type { Metadata } from 'next';
import { headers } from 'next/headers';
import * as React from 'react';
import { directionForLocale, isLocale } from '../lib/i18n';
import './globals.css';
import { SkipLink } from '@/components/skip-link';
import { ThemeProvider } from '@/components/theme-provider';

export const metadata: Metadata = {
  title: 'سندي مستندي | Sanadi Mustanadi',
  description: 'اقرأ بلغتك، وافهم العالم بلغاته. مكتبة رقمية متعددة اللغات مدعومة بالذكاء الاصطناعي.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const headerLocale = requestHeaders.get('x-sanadi-locale') ?? 'ar';
  const locale = isLocale(headerLocale) ? headerLocale : 'ar';
  const dir = directionForLocale(locale);
  return (
    <html lang={locale} dir={dir} suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <SkipLink />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
