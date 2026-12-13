import path from 'node:path';
import AdmZip from 'adm-zip';
import type { BlockType } from '@prisma/client';
import type { ParsedBlock } from './parse';

export interface DocxImage {
  data: Buffer;
  name: string;
  relationshipId: string | null;
  widthPt?: number;
  heightPt?: number;
}

export interface DocxExtraction {
  text: string;
  markdown: string;
  blocks: ParsedBlock[];
  images: DocxImage[];
}

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

interface FrameGeometry {
  widthPt?: number;
  heightPt?: number;
  leftPt?: number;
  topPt?: number;
  bordered: boolean;
}

export interface DocxPageSetup {
  widthTwips: number;
  heightTwips: number;
  orientation: 'portrait' | 'landscape';
  margin: { top: number; right: number; bottom: number; left: number };
}

interface ParseContext {
  images: DocxImage[];
  frameCount: number;
  tableCount: number;
  relationships: Map<string, string>;
  zip: AdmZip;
}

const EMU_PER_POINT = 12700;

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named[entity.toLowerCase()] ?? match;
  });
}

/** Minimal namespace-aware XML tree: enough for WordprocessingML, DrawingML and VML fallback shapes. */
function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<[^>]+>|[^<]+/g;
  let match: RegExpExecArray | null;

  while ((match = tokens.exec(xml))) {
    const token = match[0];
    if (token.startsWith('<!--') || token.startsWith('<?')) continue;
    if (token.startsWith('<![CDATA[')) {
      stack[stack.length - 1]!.text += match[1] ?? '';
      continue;
    }
    if (token.startsWith('</')) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (token.startsWith('<')) {
      const name = /^<([^\s/>]+)/.exec(token)?.[1];
      if (!name) continue;
      const attrs: Record<string, string> = {};
      const attrPattern = /([^\s=/>]+)\s*=\s*(["'])(.*?)\2/g;
      let attr: RegExpExecArray | null;
      while ((attr = attrPattern.exec(token))) attrs[attr[1]!] = decodeEntities(attr[3] ?? '');
      const node: XmlNode = { name, attrs, children: [], text: '' };
      stack[stack.length - 1]!.children.push(node);
      if (!/\/\s*>$/.test(token)) stack.push(node);
      continue;
    }
    stack[stack.length - 1]!.text += decodeEntities(token);
  }
  return root;
}

function childrenNamed(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((child) => child.name === name);
}

function descendants(node: XmlNode, name: string, skipFallback = true): XmlNode[] {
  const found: XmlNode[] = [];
  const visit = (current: XmlNode) => {
    if (skipFallback && current.name === 'mc:Fallback') return;
    if (current.name === name) found.push(current);
    current.children.forEach(visit);
  };
  node.children.forEach(visit);
  return found;
}

function first(node: XmlNode, name: string): XmlNode | undefined {
  let result: XmlNode | undefined;
  const visit = (current: XmlNode): boolean => {
    if (current.name === 'mc:Fallback') return false;
    if (current.name === name) { result = current; return true; }
    return current.children.some(visit);
  };
  node.children.some(visit);
  return result;
}

function firstAttribute(node: XmlNode, tagName: string, attribute: string): string | undefined {
  return first(node, tagName)?.attrs[attribute];
}

function emuToPoints(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const emu = Number(value);
  return Number.isFinite(emu) && emu > 0 ? Math.round((emu / EMU_PER_POINT) * 10) / 10 : undefined;
}

function styleNumber(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  const match = /(?:^|[^a-z])(?:heading|titre|title|chapter|section)\s*(\d)/i.exec(value);
  if (match) return Number(match[1]);
  const tail = /\d+$/.exec(value);
  return tail ? Number(tail[0]) : undefined;
}

function paragraphStyle(paragraph: XmlNode): { level?: number; isTitle: boolean; style: string } {
  const style = firstAttribute(paragraph, 'w:pStyle', 'w:val') ?? '';
  const normalized = style.toLowerCase().replace(/[^a-z0-9]/g, '');
  const outline = Number(firstAttribute(paragraph, 'w:outlineLvl', 'w:val') ?? NaN);
  const fromOutline = Number.isFinite(outline) && outline >= 0 ? outline + 1 : undefined;
  const fromStyle = styleNumber(style);
  const titleLike = /title|titre|documenttitle/i.test(style);
  if (titleLike) return { level: 1, isTitle: true, style };
  let level = fromStyle;
  if (fromOutline && (!level || fromOutline < level)) level = fromOutline;
  if (normalized && /heading|titre|section|chapter/.test(normalized) && !level) level = 1;
  if (level && level > 6) level = 6;
  return { ...(level ? { level } : {}), isTitle: false, style };
}

function blockTypeForLevel(level: number | undefined): BlockType {
  if (!level || level <= 1) return 'CHAPTER';
  if (level === 2) return 'HEADING';
  return 'SUBHEADING';
}

function twips(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : undefined;
}

/** Reads the page size and margins Word stored for the first section. */
function readPageSetup(body: XmlNode): DocxPageSetup | undefined {
  const section = first(body, 'w:sectPr');
  if (!section) return undefined;
  const size = first(section, 'w:pgSz');
  const widthTwips = twips(size?.attrs['w:w']);
  const heightTwips = twips(size?.attrs['w:h']);
  if (!widthTwips || !heightTwips) return undefined;
  const mar = first(section, 'w:pgMar');
  const margin = {
    top: twips(mar?.attrs['w:top']) ?? 1440,
    right: twips(mar?.attrs['w:right']) ?? 1440,
    bottom: twips(mar?.attrs['w:bottom']) ?? 1440,
    left: twips(mar?.attrs['w:left']) ?? 1440,
  };
  const declared = (size?.attrs['w:orient'] ?? '').toLowerCase();
  const orientation = declared === 'landscape' || widthTwips > heightTwips ? 'landscape' : 'portrait';
  return { widthTwips, heightTwips, orientation, margin };
}

function paragraphAlignment(paragraph: XmlNode): string | undefined {
  const value = firstAttribute(paragraph, 'w:jc', 'w:val');
  return value ? value.toLowerCase() : undefined;
}

/** True when Word recorded a hard page break or a paginated line for this paragraph. */
function hasPageBreak(paragraph: XmlNode): boolean {
  if (descendants(paragraph, 'w:pageBreakBefore', false).length > 0) return true;
  if (descendants(paragraph, 'w:lastRenderedPageBreak', false).length > 0) return true;
  return descendants(paragraph, 'w:br', false)
    .some((br) => (br.attrs['w:type'] ?? '').toLowerCase() === 'page');
}

function collectText(node: XmlNode, skipDrawings = true): string {
  if (node.name === 'mc:Fallback') return '';
  if (node.name === 'w:txbxContent') return '';
  if (skipDrawings && (node.name === 'w:drawing' || node.name === 'w:pict' || node.name === 'mc:AlternateContent')) return '';
  if (node.name === 'w:delText') return '';
  if (node.name === 'w:t') return node.text;
  if (node.name === 'w:tab') return '\t';
  if (node.name === 'w:br' || node.name === 'w:cr') return '\n';
  if (node.name === 'w:noBreakHyphen') return '-';
  const fromChildren = node.children.map((child) => collectText(child, skipDrawings)).join('');
  return `${fromChildren}${node.text ?? ''}`;
}

function cleanText(value: string): string {
  return value
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[\t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function geometryFromAncestors(ancestors: XmlNode[]): FrameGeometry {
  let widthPt: number | undefined;
  let heightPt: number | undefined;
  let leftPt: number | undefined;
  let topPt: number | undefined;
  let bordered = false;

  // Walk from the innermost shape outwards so a nearby text box does not
  // inherit dimensions from an unrelated inline image in the same paragraph.
  for (const node of [...ancestors].reverse()) {
    if (!widthPt || !heightPt) {
      const extent = first(node, 'wp:extent') ?? first(node, 'a:ext');
      if (extent) {
        widthPt = widthPt ?? emuToPoints(extent.attrs.cx);
        heightPt = heightPt ?? emuToPoints(extent.attrs.cy);
      }
    }
    if (leftPt === undefined || topPt === undefined) {
      const positionH = first(node, 'wp:positionH');
      const positionV = first(node, 'wp:positionV');
      const horizontal = positionH ? first(positionH, 'wp:posOffset') : undefined;
      const vertical = positionV ? first(positionV, 'wp:posOffset') : undefined;
      if (horizontal) leftPt = emuToPoints(horizontal.text.trim());
      if (vertical) topPt = emuToPoints(vertical.text.trim());
    }
    const line = first(node, 'a:ln');
    if (line && !first(line, 'a:noFill')) bordered = true;
    if ((node.name === 'v:shape' || node.name === 'v:rect' || node.name === 'v:group') && node.attrs.stroked !== 'f') bordered = true;
    if (node.attrs.style && (node.name.startsWith('v:') || node.name.startsWith('w:pict'))) {
      for (const declaration of node.attrs.style.split(';')) {
        const [key, rawValue] = declaration.split(':').map((part) => part?.trim().toLowerCase());
        const value = Number.parseFloat(rawValue ?? '');
        if (!Number.isFinite(value)) continue;
        if (key === 'width') widthPt = widthPt ?? value;
        if (key === 'height') heightPt = heightPt ?? value;
        if (key === 'margin-left') leftPt = leftPt ?? value;
        if (key === 'margin-top') topPt = topPt ?? value;
      }
    }
  }
  return {
    ...(widthPt ? { widthPt } : {}),
    ...(heightPt ? { heightPt } : {}),
    ...(leftPt !== undefined ? { leftPt } : {}),
    ...(topPt !== undefined ? { topPt } : {}),
    bordered,
  };
}

function readRelationships(zip: AdmZip): Map<string, string> {
  const map = new Map<string, string>();
  const entry = zip.getEntry('word/_rels/document.xml.rels');
  if (!entry) return map;
  const root = parseXml(entry.getData().toString('utf8'));
  for (const node of descendants(root, 'Relationship', false)) {
    const id = node.attrs.Id;
    const target = node.attrs.Target;
    if (id && target && /\/image$/i.test(node.attrs.Type ?? '')) map.set(id, target);
  }
  return map;
}

function findMedia(zip: AdmZip, target: string): AdmZip.IZipEntry | undefined {
  const normalized = target.replace(/^\//, '').replace(/\.\.\//g, '');
  const candidates = [
    normalized,
    normalized.startsWith('word/') ? normalized : `word/${normalized}`,
    path.posix.normalize(`word/${normalized}`),
  ];
  for (const candidate of candidates) {
    const entry = zip.getEntry(candidate);
    if (entry && !entry.isDirectory) return entry;
  }
  const base = path.posix.basename(normalized);
  return zip.getEntries().find((entry) => !entry.isDirectory && entry.entryName.endsWith(`/${base}`));
}

function imageNameFor(target: string, data: Buffer): string {
  const base = path.posix.basename(target.split('?')[0] ?? 'image');
  if (/\.[a-z0-9]+$/i.test(base)) return base;
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return `${base}.png`;
  if (data[0] === 0xff && data[1] === 0xd8) return `${base}.jpg`;
  return `${base}.img`;
}

function extractImages(node: XmlNode, context: ParseContext, ancestors: XmlNode[] = []): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const collect = (current: XmlNode, chain: XmlNode[]) => {
    if (current.name === 'mc:Fallback') return;
    if (current.name === 'a:blip') {
      const relationshipId = current.attrs['r:embed'] ?? current.attrs['r:link'];
      if (relationshipId) {
        const target = context.relationships.get(relationshipId);
        const entry = target ? findMedia(context.zip, target) : undefined;
        if (entry) {
          const data = entry.getData();
          const name = imageNameFor(target ?? entry.entryName, data);
          const geometry = geometryFromAncestors(chain);
          context.images.push({
            data,
            name,
            relationshipId,
            ...(geometry.widthPt ? { widthPt: geometry.widthPt } : {}),
            ...(geometry.heightPt ? { heightPt: geometry.heightPt } : {}),
          });
          blocks.push({
            type: 'IMAGE',
            text: `[image:${name}]`,
            level: 0,
            metadata: {
              source: 'docx-image',
              imageIndex: context.images.length,
              relationshipId,
              fileName: name,
              ...(geometry.widthPt ? { widthPt: geometry.widthPt } : {}),
              ...(geometry.heightPt ? { heightPt: geometry.heightPt } : {}),
            },
            isTranslatable: false,
          });
        }
      }
    }
    if (current.name === 'v:imagedata') {
      const relationshipId = current.attrs['r:id'];
      const target = relationshipId ? context.relationships.get(relationshipId) : undefined;
      const entry = target ? findMedia(context.zip, target) : undefined;
      if (entry && relationshipId && !context.images.some((image) => image.relationshipId === relationshipId)) {
        const data = entry.getData();
        const name = imageNameFor(target ?? entry.entryName, data);
        context.images.push({ data, name, relationshipId });
        blocks.push({
          type: 'IMAGE',
          text: `[image:${name}]`,
          level: 0,
          metadata: { source: 'docx-image', imageIndex: context.images.length, relationshipId, fileName: name },
          isTranslatable: false,
        });
      }
    }
    current.children.forEach((child) => collect(child, [...chain, child]));
  };
  collect(node, ancestors);
  return blocks;
}

function extractFrames(node: XmlNode, context: ParseContext, ancestors: XmlNode[] = []): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const visit = (current: XmlNode, chain: XmlNode[]) => {
    if (current.name === 'mc:Fallback') return;
    if (current.name === 'w:txbxContent') {
      context.frameCount += 1;
      const frameIndex = context.frameCount;
      const geometry = geometryFromAncestors(chain);
      const frameId = `docx-frame-${frameIndex}`;
      for (const paragraph of descendants(current, 'w:p')) {
        const style = paragraphStyle(paragraph);
        const text = cleanText(collectText(paragraph));
        if (!text) continue;
        blocks.push({
          type: style.level ? blockTypeForLevel(style.level) : 'PARAGRAPH',
          text,
          level: style.level ?? 0,
          metadata: {
            source: 'docx-textbox',
            frameId,
            frameIndex,
            frame: { frameId, ...geometry, textBox: true },
            ...(style.style ? { wordStyle: style.style } : {}),
          },
          isTranslatable: true,
        });
      }
      return;
    }
    current.children.forEach((child) => visit(child, [...chain, child]));
  };
  visit(node, ancestors);
  return blocks;
}

function parseCellText(cell: XmlNode): string {
  const collect = (node: XmlNode): string => {
    if (node.name === 'mc:Fallback' || node.name === 'w:txbxContent' || node.name === 'w:tbl'
      || node.name === 'w:drawing' || node.name === 'w:pict') return '';
    if (node.name === 'w:t') return node.text;
    if (node.name === 'w:tab') return ' ';
    if (node.name === 'w:br' || node.name === 'w:cr') return ' ';
    return node.children.map(collect).join('');
  };
  return cleanText(collect(cell));
}

function parseTable(table: XmlNode, context: ParseContext, ancestors: XmlNode[] = []): ParsedBlock[] {
  context.tableCount += 1;
  const tableIndex = context.tableCount;
  const rows = childrenNamed(table, 'w:tr').map((row) =>
    childrenNamed(row, 'w:tc').map((cell) => parseCellText(cell)),
  ).filter((row) => row.length > 0);
  const blocks: ParsedBlock[] = [];
  for (const cell of childrenNamed(table, 'w:tr').flatMap((tr) => childrenNamed(tr, 'w:tc'))) {
    blocks.push(...extractImages(cell, context, [...ancestors, cell]));
  }
  if (!rows.length) return blocks;
  const columns = Math.max(...rows.map((row) => row.length));
  blocks.unshift({
    type: 'TABLE',
    text: rows.map((row) => row.join(' | ')).join('\n'),
    level: 0,
    metadata: {
      source: 'docx-table',
      tableIndex,
      rows,
      rowCount: rows.length,
      columnCount: columns,
    },
    isTranslatable: true,
  });
  return blocks;
}

function hasContentNode(node: XmlNode): boolean {
  return node.name === 'w:p' || node.name === 'w:tbl' || node.children.some(hasContentNode);
}

function blockToMarkdown(block: ParsedBlock): string {
  switch (block.type) {
    case 'CHAPTER': return `# ${block.text}`;
    case 'HEADING': return `## ${block.text}`;
    case 'SUBHEADING': return `### ${block.text}`;
    case 'DOCUMENT_TITLE': return `# ${block.text}`;
    case 'LIST': return block.text.split('\n').map((line) => `- ${line}`).join('\n');
    case 'IMAGE': return `![${String(block.metadata.fileName ?? 'image')}](docx:${String(block.metadata.imageIndex ?? '')})`;
    case 'MATH': return `$${block.text}$`;
    default:
      if (block.metadata.source === 'docx-textbox') return `> ${block.text}`;
      if (block.metadata.source === 'docx-table') {
        const rows = (block.metadata.rows as string[][] | undefined) ?? [];
        return rows.map((row) => `| ${row.join(' | ')} |`).join('\n');
      }
      return block.text;
  }
}

/** Structured OOXML extraction preserving frames, raster images and tables in document order. */
export async function parseDocx(buffer: Buffer): Promise<DocxExtraction> {
  const zip = new AdmZip(buffer);
  const documentEntry = zip.getEntry('word/document.xml');
  if (!documentEntry) throw new Error('DOCX is missing word/document.xml');
  const root = parseXml(documentEntry.getData().toString('utf8'));
  const body = first(root, 'w:body') ?? root;
  const context: ParseContext = {
    images: [],
    frameCount: 0,
    tableCount: 0,
    relationships: readRelationships(zip),
    zip,
  };
  const blocks: ParsedBlock[] = [];
  let listItems: string[] = [];
  let listLevel = 0;
  // A page break can sit in its own empty paragraph; remember it so the next
  // visible block is rendered at the top of a fresh page.
  let pendingPageBreak = false;

  const flushList = () => {
    if (!listItems.length) return;
    blocks.push({
      type: 'LIST',
      text: listItems.join('\n'),
      level: listLevel,
      metadata: {
        source: 'docx-list',
        itemCount: listItems.length,
        listLevel,
        ...(pendingPageBreak ? { pageBreakBefore: true } : {}),
      },
      isTranslatable: true,
    });
    pendingPageBreak = false;
    listItems = [];
    listLevel = 0;
  };

  const parseParagraph = (paragraph: XmlNode, ancestors: XmlNode[]) => {
    const style = paragraphStyle(paragraph);
    const list = first(paragraph, 'w:numPr');
    const text = cleanText(collectText(paragraph));
    const captionStyle = /caption|legend|legende/i.test(style.style);
    const alignment = paragraphAlignment(paragraph);
    const pageBreak = hasPageBreak(paragraph);

    if (list) {
      flushList();
      if (text) {
        listLevel = Number(firstAttribute(paragraph, 'w:ilvl', 'w:val') ?? 0) || 0;
        listItems.push(text);
      }
      if (pageBreak) pendingPageBreak = true;
    } else {
      flushList();
      if (text) {
        blocks.push({
          type: captionStyle ? 'CAPTION' : style.level ? blockTypeForLevel(style.level) : 'PARAGRAPH',
          text,
          level: style.level ?? 0,
          metadata: {
            source: 'docx-paragraph',
            ...(style.style ? { wordStyle: style.style } : {}),
            ...(captionStyle ? { caption: true } : {}),
            ...(alignment ? { alignment } : {}),
            ...(pageBreak || pendingPageBreak ? { pageBreakBefore: true } : {}),
          },
          isTranslatable: true,
        });
        pendingPageBreak = false;
      } else if (pageBreak || pendingPageBreak) {
        pendingPageBreak = true;
      }
    }

    for (const frameBlock of extractFrames(paragraph, context, ancestors)) blocks.push(frameBlock);
    blocks.push(...extractImages(paragraph, context, ancestors));
  };

  const walk = (node: XmlNode, ancestors: XmlNode[] = []) => {
    for (const child of node.children) {
      if (child.name === 'mc:Fallback') continue;
      if (child.name === 'w:p') {
        parseParagraph(child, [...ancestors, child]);
        continue;
      }
      if (child.name === 'w:tbl') {
        flushList();
        const tableBlocks = parseTable(child, context, [...ancestors, child]);
        if (pendingPageBreak && tableBlocks.length) {
          tableBlocks[0] = {
            ...tableBlocks[0]!,
            metadata: { ...tableBlocks[0]!.metadata, pageBreakBefore: true },
          };
          pendingPageBreak = false;
        }
        blocks.push(...tableBlocks);
        continue;
      }
      if (hasContentNode(child)) walk(child, [...ancestors, child]);
    }
  };
  walk(body);
  flushList();

  const pageSetup = readPageSetup(body);
  if (pageSetup && blocks.length) {
    blocks[0] = { ...blocks[0]!, metadata: { ...blocks[0]!.metadata, pageSetup } };
  }

  const text = blocks.filter((block) => block.isTranslatable).map((block) => block.text).join('\n');
  return {
    text,
    markdown: blocks.map(blockToMarkdown).join('\n\n'),
    blocks,
    images: context.images,
  };
}
