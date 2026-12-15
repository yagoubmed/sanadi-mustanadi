import { Job } from 'bullmq';
import { PrismaClient, BlockType } from '@prisma/client';
import { getObject, putObject, buildGeneratedKey } from '../storage';
import { detectLanguage, extractRawText, markdownToBlocks, mergeShortParagraphs, stripTexComments, texToMarkdown, type ParsedBlock } from '../documents/parse';
import {
  buildLayout, buildVisualAnalysis, classifyVisual, getSharedOcrWorker, imageMimeType,
  isRasterImage, recognizeImage,
} from '../documents/ocr';
import { isScannedPageImage, renderPdfPages, shouldOcrPdf } from '../documents/pdf-pages';
import { createVisionAnalyzer, type VisionSuggestion } from '../ai/vision';
import { recordAiCall } from '../ai/metrics';
import { env } from '../env';
import { Logger } from '../logger';

const prisma = new PrismaClient();

interface ExtractionJobData {
  documentId: string;
  storageKey: string;
  extension: string;
  correlationId?: string;
  userId?: string;
}

interface ImageBlockLink {
  id: string;
  metadata: Record<string, unknown>;
}

function persistedSuggestion(suggestion: VisionSuggestion): Omit<VisionSuggestion, 'usage'> {
  const { usage: _usage, ...rest } = suggestion;
  return rest;
}

function isHeading(block: ParsedBlock): boolean {
  return block.type === 'CHAPTER' || block.type === 'HEADING' || block.type === 'SUBHEADING';
}

function isFrameBlock(block: ParsedBlock): boolean {
  return block.metadata.source === 'docx-textbox';
}

export async function processExtraction(job: Job<ExtractionJobData>): Promise<{ blocks: number }> {
  try {
    return await runExtraction(job);
  } catch (error) {
    // Without this, any extraction failure leaves the document in EXTRACTING
    // forever because only the READY update clears the status.
    const message = error instanceof Error ? error.message : String(error);
    try {
      await prisma.document.updateMany({
        where: { id: job.data.documentId, status: 'EXTRACTING' },
        data: { status: 'FAILED', errorMessage: message.slice(0, 4000) },
      });
    } catch (updateError) {
      Logger.error(`Could not mark document ${job.data.documentId} as FAILED`, updateError);
    }
    throw error;
  }
}

async function runExtraction(job: Job<ExtractionJobData>): Promise<{ blocks: number }> {
  const { documentId, storageKey, extension, correlationId, userId } = job.data;
  const logContext = { correlationId, documentId, userId };
  Logger.log('Extraction job started', logContext);
  await job.updateProgress(10);
  const document = await prisma.document.findUniqueOrThrow({ where: { id: documentId }, include: { versions: { where: { isCurrent: true }, take: 1 } } });
  const version = document.versions[0];
  if (!version) throw new Error('No current document version');

  const file = await getObject(storageKey);
  await job.updateProgress(30);
  const raw = await extractRawText(file, extension);
  if (extension === '.pdf' && shouldOcrPdf(raw.text)) {
    const pages = await renderPdfPages(file);
    raw.images.push(...pages);
    Logger.log(`Rendered ${pages.length} scanned page(s) for OCR in document ${documentId}`);
  }
  let markdown = raw.text;
  if (extension === '.tex' && !raw.blocks) markdown = texToMarkdown(stripTexComments(raw.text));
  await job.updateProgress(55);

  const textBlocks = mergeShortParagraphs(raw.blocks ?? markdownToBlocks(markdown));
  const extractedTexts = textBlocks.map((block) => block.text);
  const imageBlocks = new Map<number, ImageBlockLink>();
  const frameCount = textBlocks.filter(isFrameBlock).length;
  const tableCount = textBlocks.filter((block) => block.type === 'TABLE' && block.metadata.source === 'docx-table').length;

  await prisma.$transaction(async (tx) => {
    await tx.contentBlock.deleteMany({ where: { documentVersionId: version.id } });
    await tx.visualElement.deleteMany({ where: { documentId } });
  });

  let order = 0;
  const ancestors: string[] = [];
  for (const block of textBlocks) {
    // Frames keep their own bounded layout; their inner heading styles must not
    // re-parent following body paragraphs outside the frame.
    const structural = !isFrameBlock(block) && isHeading(block);
    const level = structural ? Math.min(block.level, ancestors.length) : 0;
    const parentId = structural && level > 0 ? (ancestors[level - 1] ?? null) : null;
    const created = await prisma.contentBlock.create({
      data: {
        documentId,
        documentVersionId: version.id,
        parentId,
        type: block.type as BlockType,
        orderIndex: order++,
        path: [...ancestors.slice(0, level), `${order}`],
        text: block.text,
        metadata: block.metadata as never,
        isTranslatable: block.isTranslatable,
        wordCount: block.text.split(/\s+/).filter(Boolean).length,
      },
    });
    if (structural) {
      ancestors.length = level;
      ancestors[level] = created.id;
    }
    if (typeof block.metadata.imageIndex === 'number') {
      imageBlocks.set(block.metadata.imageIndex, { id: created.id, metadata: block.metadata });
    }
  }

  const ocrWorker = raw.images.some((image) => isRasterImage(image.data)) ? await getSharedOcrWorker() : null;
  let ocrCompleted = 0;
  let ocrFailed = 0;
  let ocrSkipped = 0;
  let ocrTextBlocks = 0;
  let tablesDetected = tableCount;
  let chartsDetected = 0;
  let diagramsDetected = 0;
  const visionAnalyzer = createVisionAnalyzer();
  let visionAttempts = 0;
  let visionSuggestions = 0;
  let visionFailed = 0;
  if (ocrWorker) await job.updateProgress(65);
  for (const [index, image] of raw.images.entries()) {
    const scannedPage = isScannedPageImage(image.name);
    // A rendered vector PDF page is already the final visual; OCR on the whole
    // page would only burn CPU and cannot become a translation unit.
    const pageRender = /^pdf-page-\d+\.png$/i.test(image.name);
    const mimeType = imageMimeType(image.name, image.data);
    const extensionPart = image.name.split('.').pop() || 'bin';
    const raster = isRasterImage(image.data);
    const shouldOcr = raster && !pageRender;
    const key = buildGeneratedKey(documentId, scannedPage ? image.name : `visual-${index + 1}.${extensionPart}`);
    await putObject(key, image.data, mimeType);

    let ocr: Awaited<ReturnType<typeof recognizeImage>> | null = null;
    if (!raster) {
      ocrSkipped += 1;
    } else if (ocrWorker && shouldOcr) {
      try {
        ocr = await recognizeImage(ocrWorker, image.data);
        ocrCompleted += 1;
      } catch (error) {
        ocrFailed += 1;
        Logger.error(`OCR failed for visual ${index + 1} in document ${documentId}`, error);
      }
    }

    const analysis = ocr ? buildVisualAnalysis(ocr) : null;
    const detectedKind = analysis?.kind ?? classifyVisual('IMAGE', ocr?.text ?? '');
    if (analysis?.kind === 'TABLE') tablesDetected += 1;
    if (analysis?.kind === 'CHART') chartsDetected += 1;
    if (analysis?.kind === 'DIAGRAM') diagramsDetected += 1;

    // Optional AI review only ADDS a clearly labeled suggestion. The local
    // heuristic above remains the authoritative reconstruction.
    let suggestion: VisionSuggestion | null = null;
    if (visionAnalyzer && ocr && visionAttempts < env.visionMaxImages) {
      visionAttempts += 1;
      const startedAt = Date.now();
      try {
        suggestion = await visionAnalyzer.analyze({
          image: image.data,
          mimeType,
          ocrText: ocr.text,
          heuristic: analysis,
          documentId,
          correlationId,
        });
        if (suggestion) {
          visionSuggestions += 1;
          await recordAiCall(prisma, {
            ...logContext,
            kind: 'VISION',
            provider: suggestion.provider,
            model: suggestion.model,
            status: 'SUCCESS',
            startedAt,
            usage: suggestion.usage,
          });
        } else {
          visionFailed += 1;
          await recordAiCall(prisma, {
            ...logContext,
            kind: 'VISION',
            provider: visionAnalyzer.code,
            model: visionAnalyzer.model,
            status: 'FAILURE',
            startedAt,
            errorMessage: 'No parseable visual suggestion was returned',
          });
        }
      } catch (error) {
        visionFailed += 1;
        const message = error instanceof Error ? error.message : String(error);
        Logger.error(`AI visual review failed for visual ${index + 1} in document ${documentId}`, error, logContext);
        await recordAiCall(prisma, {
          ...logContext,
          kind: 'VISION',
          provider: visionAnalyzer.code,
          model: visionAnalyzer.model,
          status: 'FAILURE',
          startedAt,
          errorMessage: message,
        });
      }
    }

    const visual = await prisma.visualElement.create({
      data: {
        documentId,
        kind: scannedPage ? 'PAGE' : detectedKind,
        originalStorageKey: key,
        ocrText: ocr?.text || null,
        ...(ocr ? {
          coordinates: {
            ...buildLayout(ocr.regions),
            semantic: analysis,
            ...(suggestion ? { aiSuggestion: persistedSuggestion(suggestion) } : {}),
          } as never,
        } : {}),
        status: ocr ? 'OCR_COMPLETE' : shouldOcr && ocrWorker ? 'OCR_FAILED' : raster ? 'EXTRACTED' : 'UNSUPPORTED_FORMAT',
      },
    });

    const linkedImage = imageBlocks.get(index + 1);
    if (linkedImage) {
      await prisma.contentBlock.update({
        where: { id: linkedImage.id },
        data: {
          metadata: {
            ...linkedImage.metadata,
            visualElementId: visual.id,
            mimeType,
            fileName: linkedImage.metadata.fileName ?? image.name,
            ocrAvailable: Boolean(ocr?.text),
          } as never,
        },
      });
    }

    // Embedded images stay images. OCR text is kept with the visual for review;
    // only rasterized pages without their own IMAGE block become text captions.
    if (ocr?.text && ocr.text.length >= 12 && !linkedImage) {
      const caption = await prisma.contentBlock.create({
        data: {
          documentId,
          documentVersionId: version.id,
          parentId: null,
          type: 'CAPTION',
          orderIndex: order++,
          path: [scannedPage ? image.name : `visual-${index + 1}`],
          text: ocr.text,
          metadata: {
            visualElementId: visual.id,
            ocrProvider: ocr.provider,
            ocrConfidence: ocr.confidence,
            source: scannedPage ? 'scanned-pdf-page' : 'embedded-image-ocr',
            detectedKind,
            semanticSummary: analysis?.summary ?? null,
            semantic: analysis?.details ?? null,
            aiVisionSuggestion: suggestion ? {
              provider: suggestion.provider,
              model: suggestion.model,
              summary: suggestion.summary,
              kind: suggestion.kind,
              confidence: suggestion.confidence,
              status: suggestion.status,
              reviewRequired: suggestion.reviewRequired,
              simulated: suggestion.simulated,
            } : null,
          } as never,
          isTranslatable: true,
          wordCount: ocr.text.split(/\s+/).filter(Boolean).length,
        },
      });
      await prisma.visualElement.update({ where: { id: visual.id }, data: { contentBlockId: caption.id } });
      extractedTexts.push(ocr.text);
      ocrTextBlocks += 1;
    }
  }

  const totalBlocks = textBlocks.length + ocrTextBlocks;
  if (totalBlocks === 0) throw new Error('No structured content could be extracted from this document; enable OCR for scanned pages if needed');

  const detected = detectLanguage(extractedTexts.join(' '));
  await prisma.document.update({
    where: { id: documentId },
    data: {
      status: 'READY',
      detectedLanguageCode: detected,
      extractionMetadata: {
        blockCount: totalBlocks,
        imageCount: raw.images.length,
        scannedPageCount: raw.images.filter((image) => isScannedPageImage(image.name)).length,
        frameCount,
        tableCount,
        ocrEnabled: Boolean(ocrWorker),
        ocrCompleted,
        ocrFailed,
        ocrSkipped,
        ocrTextBlocks,
        tablesDetected,
        chartsDetected,
        diagramsDetected,
        visionEnabled: Boolean(visionAnalyzer),
        visionProvider: visionAnalyzer?.code ?? null,
        visionModel: visionAnalyzer?.model ?? null,
        visionSuggestions,
        visionFailed,
        visionAttempts,
        correlationId: correlationId ?? null,
        extractedAt: new Date().toISOString(),
      } as never,
    },
  });
  await job.updateProgress(100);
  return { blocks: totalBlocks };
}
