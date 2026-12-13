import { headers } from 'next/headers';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import RootLayout from '../app/layout';
import { middleware } from '../middleware';
import { directionForLocale, isLocale, t } from './i18n';

vi.mock('next/headers', () => ({ headers: vi.fn() }));

function requestLocale(value: string | null) {
  vi.mocked(headers).mockResolvedValue(new Headers(value ? { 'x-sanadi-locale': value } : {}));
}

describe('interface locale direction', () => {
  it('maps Arabic to RTL and English/French to LTR', () => {
    expect(directionForLocale('ar')).toBe('rtl');
    expect(directionForLocale('en')).toBe('ltr');
    expect(directionForLocale('fr')).toBe('ltr');
    expect(isLocale('ar')).toBe(true);
    expect(isLocale('de')).toBe(false);
  });

  it('renders the root html element with Arabic RTL by default', async () => {
    requestLocale(null);
    const element = await RootLayout({ children: null });
    expect(element.type).toBe('html');
    expect(element.props.lang).toBe('ar');
    expect(element.props.dir).toBe('rtl');
  });

  it('renders English and French with LTR', async () => {
    for (const locale of ['en', 'fr']) {
      requestLocale(locale);
      const element = await RootLayout({ children: null });
      expect(element.props.lang).toBe(locale);
      expect(element.props.dir).toBe('ltr');
    }
  });

  it('ignores an invalid locale header and falls back to Arabic RTL', async () => {
    requestLocale('de');
    const element = await RootLayout({ children: null });
    expect(element.props.lang).toBe('ar');
    expect(element.props.dir).toBe('rtl');
  });
});

describe('visual review labels', () => {
  it('localizes the AI suggestion and human-review labels in all three interfaces', () => {
    expect(t('ar', 'localAnalysis')).toBe('التحليل المحلي');
    expect(t('ar', 'aiVisualSuggestion')).toBe('اقتراح الذكاء الاصطناعي');
    expect(t('en', 'needsHumanReview')).toBe('Needs human review');
    expect(t('fr', 'localAnalysis')).toBe('Analyse locale');
    expect(t('fr', 'aiVisualSuggestion')).toBe('Suggestion IA');
  });
});

describe('translator balance labels', () => {
  it('localizes balance, outstanding amounts and settlement in all three interfaces', () => {
    expect(t('ar', 'balance')).toBe('الرصيد');
    expect(t('ar', 'outstandingCredit')).toBe('الرصيد المستحق');
    expect(t('en', 'balance')).toBe('Balance');
    expect(t('en', 'settlementNote')).toBe('Settlement note');
    expect(t('fr', 'balance')).toBe('Solde');
    expect(t('fr', 'adminCreditRates')).toBe('Tarifs par paire de langues');
  });
});

describe('locale middleware', () => {
  it('redirects the root and unprefixed paths to Arabic', () => {
    const root = middleware(new NextRequest('http://localhost/'));
    expect(root.status).toBe(307);
    expect(root.headers.get('location')).toBe('http://localhost/ar');

    const other = middleware(new NextRequest('http://localhost/library'));
    expect(other.headers.get('location')).toBe('http://localhost/ar/library');
  });

  it('propagates a known locale header to the root layout', () => {
    const response = middleware(new NextRequest('http://localhost/en/library'));
    expect(response.status).not.toBeGreaterThan(399);
    const propagated = response.headers.get('x-sanadi-locale')
      ?? response.headers.get('x-middleware-request-x-sanadi-locale');
    expect(propagated).toBe('en');
  });
});
