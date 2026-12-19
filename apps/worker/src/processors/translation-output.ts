export interface TranslationOutput {
  blockId: string;
  text: string;
}

export function requireCompleteTranslationOutput(
  expectedBlockIds: string[],
  translations: TranslationOutput[],
): TranslationOutput[] {
  const byBlockId = new Map(
    translations.filter((translation) => translation.text.trim()).map((translation) => [translation.blockId, translation.text]),
  );
  const missing = expectedBlockIds.filter((blockId) => !byBlockId.has(blockId));
  if (missing.length) {
    throw new Error(`Incomplete translation response: ${missing.length} segment(s) have no translated text`);
  }
  return expectedBlockIds.map((blockId) => ({ blockId, text: byBlockId.get(blockId)! }));
}

export function hasRetriesRemaining(attemptsMade: number, attempts: number | undefined): boolean {
  return attemptsMade + 1 < Math.max(1, attempts ?? 1);
}
