import { describe, expect, it, vi } from 'vitest';
import { processLatexCompile } from './latex.processor';

function fakeJob(data: Record<string, unknown>) {
  return {
    id: 'latex-job-1',
    data,
    updateProgress: vi.fn().mockResolvedValue(undefined),
    updateData: vi.fn().mockResolvedValue(undefined),
  } as never;
}

describe('LaTeX compilation job validation', () => {
  it('rejects source without a LaTeX document environment before invoking XeLaTeX', async () => {
    await expect(processLatexCompile(fakeJob({
      documentId: 'doc1',
      languageCode: 'ar',
      source: 'this is not a LaTeX document',
    }))).rejects.toThrow();
  });

  it('requires the owning document id in the queue payload', async () => {
    await expect(processLatexCompile(fakeJob({
      languageCode: 'ar',
      source: '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}',
    }))).rejects.toThrow();
  });
});
