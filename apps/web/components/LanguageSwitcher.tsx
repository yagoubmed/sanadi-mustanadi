'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
    <div className="flex items-center gap-1 rounded-lg bg-white/10 p-1">
      {(Object.keys(labels) as Locale[]).map((code) => (
        <Link
          key={code}
          href={switchTo(code)}
          className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${locale === code ? 'bg-white text-navy-800' : 'text-white/80 hover:text-white'}`}
        >
          {labels[code]}
        </Link>
      ))}
    </div>
  );
}
