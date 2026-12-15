import { describe, expect, it, vi } from 'vitest';
import { LibraryService } from './library.service';

function harness(items: unknown[] = []) {
  const findMany = vi.fn().mockResolvedValue(items);
  const count = vi.fn().mockResolvedValue(items.length);
  const prisma = {
    $transaction: vi.fn((operations: Promise<unknown>[]) => Promise.all(operations)),
    document: { findMany, count },
  };
  const access = { assert: vi.fn(), can: vi.fn() };
  const storage = { presignedGetUrl: vi.fn().mockResolvedValue('https://storage.local/cover') };
  const service = new LibraryService(prisma as never, access as never, storage as never);
  return { service, prisma, findMany, count, storage };
}

describe('LibraryService.search', () => {
  it('combines text, category and language filters with AND instead of replacing the text search', async () => {
    const { service, findMany } = harness();

    await service.search({ q: 'physics', category: 'books', translatedLanguage: 'fr' }, undefined);

    const where = findMany.mock.calls[0]![0].where;
    expect(where.visibility).toBe('PUBLIC');
    expect(where.AND).toHaveLength(3);
    expect(where.AND[0].OR).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: { contains: 'physics', mode: 'insensitive' } }),
    ]));
    expect(where.AND[1]).toEqual({ category: { slug: 'books' } });
    expect(where.AND[2]).toEqual({
      OR: [
        { originalLanguage: { code: 'fr' } },
        { languages: { some: { isPublished: true, language: { code: 'fr' } } } },
      ],
    });
  });

  it('returns the selected total for the filtered query', async () => {
    const { service, count } = harness([]);
    count.mockResolvedValue(7);

    const result = await service.search({ q: '', translatedLanguage: 'ar', page: 2, pageSize: 5 }, undefined);

    expect(result).toMatchObject({ total: 7, page: 2, pageSize: 5 });
  });

  it('exposes an approved original/translation pair for library cards', async () => {
    const { service } = harness([{
      id: 'doc-1',
      coverStorageKey: null,
      originalFilename: 'book.pdf',
      translations: [{
        currentVersion: { translatedText: 'Approved translation' },
        sourceBlock: { text: 'Source paragraph' },
        targetLanguage: { code: 'fr' },
      }],
    }]);

    const result = await service.search({}, undefined);

    expect(result.items[0]?.preview).toEqual({
      languageCode: 'fr',
      originalText: 'Source paragraph',
      translatedText: 'Approved translation',
    });
  });

  it('adds a short-lived cover URL only for documents with a cover', async () => {
    const { service, storage } = harness([{
      id: 'doc-1',
      coverStorageKey: 'covers/doc-1.png',
      originalFilename: 'book.pdf',
    }]);

    const result = await service.search({}, undefined);

    expect(result.items[0]).toEqual(expect.objectContaining({
      coverUrl: 'https://storage.local/cover',
    }));
    expect(storage.presignedGetUrl).toHaveBeenCalledWith(
      'covers/doc-1.png',
      'book.pdf',
      undefined,
      'inline',
    );
  });
});
