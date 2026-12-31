'use client';

import { useEffect } from 'react';
import { directionForLocale, type Locale } from '../lib/i18n';

/** Client-side locale navigation does not re-render the root <html> element, so keep lang/dir in sync. */
export function DirectionSync({ locale }: { locale: Locale }) {
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = directionForLocale(locale);
  }, [locale]);
  return null;
}
