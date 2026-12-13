import type { Locale } from './i18n';

function intlLocale(locale: Locale): string {
  return locale === 'ar' ? 'ar' : locale === 'fr' ? 'fr-FR' : 'en-US';
}

/**
 * Ledger amounts keep four decimals because a quarter of a cent is meaningful.
 * Arabic uses the Latin currency shape (`$0.6667`) so RTL tables never flip the
 * symbol or the decimal part; French keeps its comma separator.
 */
export function formatMoney(amount: number, locale: Locale): string {
  const numberLocale = locale === 'ar' ? 'en-US' : intlLocale(locale);
  return new Intl.NumberFormat(numberLocale, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(amount);
}

export function formatDate(value: string | null, locale: Locale): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium' }).format(new Date(value));
}
