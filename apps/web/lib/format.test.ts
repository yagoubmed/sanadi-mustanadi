import { describe, expect, it } from 'vitest';
import { formatMoney } from './format';

describe('formatMoney', () => {
  it('keeps Arabic ledger amounts in left-to-right dollar form with four decimals', () => {
    const formatted = formatMoney(0.6667, 'ar');
    expect(formatted).toContain('$');
    expect(formatted).toContain('0.6667');
    expect(formatted.trimStart().startsWith('$')).toBe(true);
  });

  it('keeps French decimal commas while using the dollar symbol', () => {
    const formatted = formatMoney(0.6667, 'fr');
    expect(formatted).toContain('0,6667');
    expect(formatted).toContain('$');
  });
});
