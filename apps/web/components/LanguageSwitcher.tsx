'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Languages } from 'lucide-react';
import type { Locale } from '../lib/i18n';

const labels: Record<Locale, string> = { ar: 'العربية', en: 'English', fr: 'Français' };

export function LanguageSwitcher({ locale }: { locale: Locale }) {
  const pathname = usePathname();
  const switchTo = (next: Locale) => {
    const segments = pathname.split('/');
    segments[1] = next;
    return segments.join('/');
  };
  return (
    <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 p-1 shadow-inset">
      <Languages size={14} className="mx-1 hidden text-gold-300 sm:block" aria-hidden="true" />
      {(Object.keys(labels) as Locale[]).map((code) => (
        <Link
          key={code}
          href={switchTo(code)}
          aria-current={locale === code ? 'true' : undefined}
          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-300 ${
            locale === code
              ? 'bg-gradient-to-br from-gold-300 to-gold-500 text-navy-950 shadow-sm'
              : 'text-white/70 hover:bg-white/10 hover:text-white'
          }`}
        >
          {labels[code]}
        </Link>
      ))}
    </div>
  );
}
