import { describe, expect, it } from 'vitest';
import { hasRetriesRemaining, requireCompleteTranslationOutput } from './translation-output';

describe('translation task failure handling', () => {
  it('fails a partially translated chunk instead of reporting it as completed', () => {
    expect(() => requireCompleteTranslationOutput(
      ['block-1', 'block-2'],
      [{ blockId: 'block-1', text: 'ترجمة' }, { blockId: 'block-2', text: '  ' }],
    )).toThrow('Incomplete translation response: 1 segment(s) have no translated text');
  });

  it('does not mark a task failed until all configured job attempts are exhausted', () => {
    expect(hasRetriesRemaining(0, 3)).toBe(true);
    expect(hasRetriesRemaining(1, 3)).toBe(true);
    expect(hasRetriesRemaining(2, 3)).toBe(false);
    expect(hasRetriesRemaining(0, undefined)).toBe(false);
  });
});
