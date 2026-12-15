import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import AdmZip from 'adm-zip';
import { latexCompileSchema } from '@sanadi/shared';
import { z } from 'zod';
import { env } from '../env';
import { getObject, putObject, buildGeneratedKey } from '../storage';
import { collectLatexAssets, type TextSegment } from './export-format';
import { loadImages } from './export.processor';
import { normalizeZipPath, selectLatexRoot } from '../documents/parse';

const prisma = new PrismaClient();

const MAX_STAGED_FILE_BYTES = 20 * 1024 * 1024;
const MAX_STAGED_TOTAL_BYTES = 80 * 1024 * 1024;

/**
 * Uploaded LaTeX projects keep their figures, styles and `\input` files inside
 * the ZIP. Stage the project next to `main.tex` (removing a single wrapper
 * folder such as `paper/`) so the compiler can resolve relative paths.
 */
async function stageLatexProject(buffer: Buffer, workDir: string): Promise<void> {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    return;
  }
  const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
  const root = selectLatexRoot(entries);
  if (!root) return;
  const rootName = normalizeZipPath(root.entryName);
  const rootDir = path.posix.dirname(rootName) === '.' ? '' : `${path.posix.dirname(rootName)}/`;
  const workRoot = path.resolve(workDir);
  let total = 0;
  for (const entry of entries) {
    const name = normalizeZipPath(entry.entryName);
    if (!name) continue;
    const relative = rootDir && name.startsWith(rootDir) ? name.slice(rootDir.length) : name;
    if (!relative || relative === 'main.tex' || relative.startsWith('../') || path.posix.isAbsolute(relative)) continue;
    const data = entry.getData();
    if (data.length > MAX_STAGED_FILE_BYTES) continue;
    total += data.length;
    if (total > MAX_STAGED_TOTAL_BYTES) break;
    const target = path.resolve(workRoot, relative);
    if (target !== workRoot && !target.startsWith(`${workRoot}${path.sep}`)) continue;
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, data);
  }
}

/**
 * TeX exports reference figures as `images/image-NNNN.ext`. Before compiling,
 * stage the same files into the compiler workspace so the bundle source builds.
 */
async function stageDocumentImages(documentId: string, workDir: string): Promise<void> {
  const version = await prisma.documentVersion.findFirst({
    where: { documentId, isCurrent: true },
    orderBy: { createdAt: 'desc' },
  });
  if (!version) return;
  const blocks = await prisma.contentBlock.findMany({
    where: { documentVersionId: version.id },
    orderBy: { orderIndex: 'asc' },
  });
  if (!blocks.some((block) => block.type === 'IMAGE')) return;
  const images = await loadImages(documentId, blocks);
  if (!images.size) return;
  const segments = blocks.map((block): TextSegment => ({
    type: block.type,
    source: block.text ?? '',
    translated: null,
    metadata: (block.metadata ?? {}) as Record<string, unknown>,
    ...(images.has(block.id) ? { image: images.get(block.id)! } : {}),
  }));
  const assets = collectLatexAssets(segments);
  if (!assets.length) return;
  const imagesDir = path.join(workDir, 'images');
  await fs.promises.mkdir(imagesDir, { recursive: true });
  await Promise.all(assets.map((asset) => fs.promises.writeFile(path.join(imagesDir, asset.name), asset.data)));
}

/** Runs one XeLaTeX pass and appends its output to the shared compiler log. */
function runXelatex(workDir: string, onLog: (chunk: string) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(env.xelatexBin, [
      '-interaction=nonstopmode',
      '-halt-on-error',
      '-file-line-error',
      '-no-shell-escape',
      `-output-directory=${workDir}`,
      'main.tex',
    ], {
      cwd: workDir,
      env: { ...process.env, TEXINPUTS: `${workDir}${path.delimiter}${process.env.TEXINPUTS ?? ''}` },
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`LaTeX compilation timed out after ${env.latexCompileTimeoutMs}ms`));
    }, env.latexCompileTimeoutMs);

    const collect = (chunk: Buffer) => onLog(chunk.toString('utf8'));
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Unable to start ${env.xelatexBin}: ${error.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
}

export async function processLatexCompile(job: Job): Promise<{ fileId: string }> {
  const data = latexCompileSchema.extend({ documentId: z.string().min(1) }).parse(job.data);
  let compileLog = '';
  const appendLog = (chunk: string) => {
    compileLog = (compileLog + chunk).slice(-12000);
  };

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sanadi-latex-'));
  try {
    const document = await prisma.document.findUnique({
      where: { id: data.documentId },
      select: { originalFilename: true, storageKey: true },
    });
    if (document && /\.zip$/i.test(document.originalFilename)) {
      try {
        const project = await getObject(document.storageKey);
        await stageLatexProject(project, workDir);
      } catch (error) {
        appendLog(`Unable to stage the uploaded LaTeX project: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
    await fs.promises.writeFile(path.join(workDir, 'main.tex'), data.source, 'utf8');
    if (data.source.includes('\\includegraphics')) {
      await stageDocumentImages(data.documentId, workDir);
    }

    const pdfPath = path.join(workDir, 'main.pdf');
    for (let pass = 1; pass <= 2; pass += 1) {
      const code = await runXelatex(workDir, appendLog);
      if (code !== 0 && (pass === 1 || !fs.existsSync(pdfPath))) {
        throw new Error(`XeLaTeX pass ${pass} failed with exit code ${code}`);
      }
      await job.updateProgress(pass === 1 ? 45 : 80);
    }

    const pdf = await fs.promises.readFile(pdfPath);
    if (!pdf.subarray(0, 5).toString('latin1').startsWith('%PDF')) {
      throw new Error('XeLaTeX did not produce a valid PDF');
    }

    const filename = `${data.languageCode}-latex-preview.pdf`;
    const storageKey = buildGeneratedKey(data.documentId, filename);
    await putObject(storageKey, pdf, 'application/pdf');
    const language = await prisma.language.findUniqueOrThrow({ where: { code: data.languageCode } });
    const file = await prisma.generatedFile.create({
      data: {
        documentId: data.documentId,
        languageId: language.id,
        format: 'pdf',
        kind: 'LATEX_PREVIEW',
        storageKey,
        fileSize: pdf.length,
        checksum: createHash('sha256').update(pdf).digest('hex'),
      },
    });
    await job.updateProgress(100);
    return { fileId: file.id };
  } catch (error) {
    await job.updateData({ ...job.data, compileLog });
    throw error;
  } finally {
    await fs.promises.rm(workDir, { recursive: true, force: true });
  }
}
