import AdmZip from 'adm-zip';

/**
 * Patches an owner-uploaded DOCX with approved translations without rebuilding
 * the document. Only the text inside existing w:t nodes changes: styles, page
 * breaks, tables, headers, VML/DrawingML and every media file stay byte-identical,
 * so LibreOffice renders the same form and all the original figures.
 */

export interface DocxTranslationPatch {
  blockId: string;
  sourceText: string;
  translatedText: string;
  metadata: Record<string, unknown>;
}

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  parent?: XmlNode;
  text: string;
  openStart: number;
  openEnd: number;
  closeStart: number;
  end: number;
  selfClosing: boolean;
  textStart?: number;
  textEnd?: number;
}

interface Edit {
  start: number;
  end: number;
  text: string;
  seq: number;
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (/^#x/i.test(entity)) {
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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Same tokenizer as docx.ts, with source offsets so edits can be surgical. */
function parseXml(xml: string): XmlNode {
  const root: XmlNode = {
    name: '#document', attrs: {}, children: [], text: '',
    openStart: 0, openEnd: 0, closeStart: xml.length, end: xml.length, selfClosing: true,
  };
  const stack = [root];
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<[^>]+>|[^<]+/g;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(xml))) {
    const token = match[0];
    const start = match.index;
    const end = start + token.length;
    if (token.startsWith('<!--') || token.startsWith('<?')) continue;
    if (token.startsWith('<![CDATA[')) {
      appendText(stack[stack.length - 1]!, match[1] ?? '', start, end);
      continue;
    }
    if (token.startsWith('</')) {
      if (stack.length > 1) {
        const node = stack.pop()!;
        node.closeStart = start;
        node.end = end;
      }
      continue;
    }
    if (token.startsWith('<')) {
      const name = /^<([^\s/>]+)/.exec(token)?.[1];
      if (!name) continue;
      const attrs: Record<string, string> = {};
      const attrPattern = /([^\s=/>]+)\s*=\s*(["'])(.*?)\2/g;
      let attr: RegExpExecArray | null;
      while ((attr = attrPattern.exec(token))) attrs[attr[1]!] = decodeEntities(attr[3] ?? '');
      const selfClosing = /\/\s*>$/.test(token);
      const node: XmlNode = {
        name, attrs, children: [], parent: stack[stack.length - 1], text: '',
        openStart: start, openEnd: end, closeStart: end, end, selfClosing,
      };
      stack[stack.length - 1]!.children.push(node);
      if (!selfClosing) stack.push(node);
      continue;
    }
    appendText(stack[stack.length - 1]!, decodeEntities(token), start, end);
  }
  return root;
}

function appendText(node: XmlNode, text: string, start: number, end: number): void {
  node.text += text;
  if (node.textStart === undefined) node.textStart = start;
  node.textEnd = end;
}

function descendants(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  if (node.name === name) out.push(node);
  for (const child of node.children) descendants(child, name, out);
  return out;
}

function childrenNamed(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((child) => child.name === name);
}

function isInsideTextbox(node: XmlNode): boolean {
  let current: XmlNode | undefined = node;
  while (current) {
    if (current.name === 'w:txbxContent') return true;
    current = current.parent;
  }
  return false;
}

/** Paragraphs of a table cell, excluding those belonging to a nested table. */
function cellParagraphs(cell: XmlNode): XmlNode[] {
  return descendants(cell, 'w:p').filter((paragraph) => {
    let current = paragraph.parent;
    while (current && current !== cell) {
      if (current.name === 'w:tbl') return false;
      current = current.parent;
    }
    return true;
  });
}

/** Mirrors collectText() in docx.ts so lookups use the exact extracted text. */
function collectText(node: XmlNode, skipDrawings = true): string {
  if (node.name === 'mc:Fallback' || node.name === 'w:txbxContent') return '';
  if (skipDrawings && (node.name === 'w:drawing' || node.name === 'w:pict' || node.name === 'mc:AlternateContent')) return '';
  if (node.name === 'w:delText') return '';
  if (node.name === 'w:t') return node.text;
  if (node.name === 'w:tab') return '\t';
  if (node.name === 'w:br' || node.name === 'w:cr') return '\n';
  if (node.name === 'w:noBreakHyphen') return '-';
  return `${node.children.map((child) => collectText(child, skipDrawings)).join('')}${node.text ?? ''}`;
}

function cleanText(value: string): string {
  return value
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const key = (value: string): string => cleanText(value ?? '');
const isRtl = (value: string): boolean => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/u.test(value);

/**
 * Replace the text of an existing paragraph. The first run keeps its original
 * properties and receives the whole translation; the remaining runs are emptied.
 */
function patchParagraph(
  paragraph: XmlNode,
  xml: string,
  translated: string,
  edits: Edit[],
  patchedNodes: WeakSet<XmlNode>,
  blankOnly = false,
): void {
  const paragraphInTextbox = isInsideTextbox(paragraph);
  const texts = descendants(paragraph, 'w:t').filter((node) => {
    if (patchedNodes.has(node)) return false;
    // A drawing's text box is patched through its own paragraph, not through
    // the outer paragraph that happens to contain the drawing.
    if (isInsideTextbox(node) !== paragraphInTextbox) return false;
    let current: XmlNode | undefined = node;
    while (current && current !== paragraph) {
      // The fallback branch of AlternateContent mirrors the rendered branch;
      // editing both would duplicate the same text edit at different offsets.
      if (current.name === 'mc:Fallback') return false;
      current = current.parent;
    }
    return true;
  });
  if (!texts.length) return;
  for (const node of texts) patchedNodes.add(node);
  const [first, ...rest] = texts as [XmlNode, ...XmlNode[]];
  const value = blankOnly ? '' : translated;
  edits.push({
    start: first.textStart ?? first.openEnd,
    end: first.textEnd ?? first.openEnd,
    text: escapeXml(value.replace(/\r/g, '').replace(/\n/g, ' ')),
    seq: edits.length,
  });
  const openTag = xml.slice(first.openStart, first.openEnd);
  if (!/xml:space\s*=/.test(openTag)) {
    edits.push({ start: first.openEnd - 1, end: first.openEnd - 1, text: ' xml:space="preserve"', seq: edits.length });
  }
  for (const node of rest) {
    edits.push({
      start: node.textStart ?? node.openEnd,
      end: node.textEnd ?? node.openEnd,
      text: '',
      seq: edits.length,
    });
  }
  if (blankOnly || !isRtl(translated)) return;
  // Arabic needs RTL paragraph direction even though the source was LTR French.
  let pPr = childrenNamed(paragraph, 'w:pPr')[0];
  if (!pPr) {
    edits.push({ start: paragraph.openEnd, end: paragraph.openEnd, text: '<w:pPr><w:jc w:val="right"/><w:bidi/></w:pPr>', seq: edits.length });
    return;
  }
  const jc = childrenNamed(pPr, 'w:jc')[0];
  if (jc) {
    edits.push({ start: jc.openStart, end: jc.end, text: '<w:jc w:val="right"/>', seq: edits.length });
  } else {
    edits.push({ start: pPr.openEnd, end: pPr.openEnd, text: '<w:jc w:val="right"/>', seq: edits.length });
  }
  if (!childrenNamed(pPr, 'w:bidi').length) {
    edits.push({ start: pPr.openEnd, end: pPr.openEnd, text: '<w:bidi/>', seq: edits.length });
  }
}

function applyEdits(xml: string, edits: Edit[]): string {
  let result = xml;
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.seq - a.seq);
  for (const edit of sorted) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

/** Patch only what the owner's translations cover; return null for other formats. */
export function translateDocxInPlace(buffer: Buffer, patches: DocxTranslationPatch[]): Buffer | null {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    return null;
  }
  let xml: string;
  try {
    xml = zip.readAsText('word/document.xml');
  } catch {
    return null;
  }
  if (!patches.length) return null;

  const root = parseXml(xml);
  const body = descendants(root, 'w:body')[0];
  if (!body) return null;
  const paragraphs = descendants(body, 'w:p');
  const texts = paragraphs.map((paragraph) => key(collectText(paragraph)));

  const exact = new Map<string, DocxTranslationPatch>();
  for (const patch of patches) {
    const source = key(patch.sourceText);
    if (source && !exact.has(source)) exact.set(source, patch);
  }

  const usedParagraphs = new Set<number>();
  const edits: Edit[] = [];
  // A paragraph inside a text box is also a descendant of its outer paragraph,
  // so the same w:t node can be visited twice. Never edit one node twice.
  const patchedNodes = new WeakSet<XmlNode>();

  const mark = (from: number, to: number) => {
    for (let index = from; index <= to; index++) usedParagraphs.add(index);
  };

  // Table cells are stored as one TABLE block ("cell | cell" per row).
  for (const table of descendants(body, 'w:tbl')) {
    const cells = childrenNamed(table, 'w:tr').map((row) => childrenNamed(row, 'w:tc')
      .map((cell) => key(cellParagraphs(cell).map((p) => key(collectText(p))).filter(Boolean).join(' '))));
    const patch = exact.get(key(cells.map((row) => row.join(' | ')).join('\n')));
    if (!patch) continue;
    const translatedCells = patch.translatedText.split('\n').map((row) => row.split(' | '));
    childrenNamed(table, 'w:tr').forEach((row, rowIndex) => {
      childrenNamed(row, 'w:tc').forEach((cell, cellIndex) => {
        const cellParas = cellParagraphs(cell).filter((p) => key(collectText(p)));
        if (!cellParas.length) return;
        patchParagraph(cellParas[0]!, xml, translatedCells[rowIndex]?.[cellIndex] ?? patch.translatedText, edits, patchedNodes);
        mark(paragraphs.indexOf(cellParas[0]!), paragraphs.indexOf(cellParas[0]!));
        for (const extra of cellParas.slice(1)) {
          patchParagraph(extra, xml, '', edits, patchedNodes, true);
          mark(paragraphs.indexOf(extra), paragraphs.indexOf(extra));
        }
      });
    });
  }

  for (let index = 0; index < paragraphs.length; index++) {
    const paragraphText = texts[index] ?? '';
    if (usedParagraphs.has(index) || !paragraphText) continue;
    const direct = exact.get(paragraphText);
    if (direct) {
      patchParagraph(paragraphs[index]!, xml, direct.translatedText, edits, patchedNodes);
      mark(index, index);
      continue;
    }
    let matched = false;
    for (const separator of [' ', '\n']) {
      let joined = paragraphText;
      for (let end = index + 1; end < Math.min(index + 16, paragraphs.length); end++) {
        if (!texts[end]) continue;
        joined = key(`${joined}${separator}${texts[end]}`);
        const patch = exact.get(joined);
        if (!patch) continue;
        const lines = separator === '\n' ? patch.translatedText.split('\n') : [];
        if (lines.length === end - index + 1) {
          for (let offset = 0; offset <= end - index; offset++) {
            patchParagraph(paragraphs[index + offset]!, xml, lines[offset] ?? '', edits, patchedNodes);
          }
        } else {
          patchParagraph(paragraphs[index]!, xml, patch.translatedText, edits, patchedNodes);
          for (let offset = 1; offset <= end - index; offset++) {
            patchParagraph(paragraphs[index + offset]!, xml, '', edits, patchedNodes, true);
          }
        }
        mark(index, end);
        matched = true;
        break;
      }
      if (matched) break;
    }
    if (matched) continue;

    // A short paragraph may have been merged into the previous one.
    let preceding = paragraphText;
    for (let start = index - 1; start >= Math.max(0, index - 5); start--) {
      if (usedParagraphs.has(start) || !texts[start]) continue;
      preceding = key(`${texts[start]} ${preceding}`);
      const patch = exact.get(preceding);
      if (!patch) continue;
      patchParagraph(paragraphs[start]!, xml, patch.translatedText, edits, patchedNodes);
      for (let offset = start + 1; offset <= index; offset++) {
        patchParagraph(paragraphs[offset]!, xml, '', edits, patchedNodes, true);
      }
      mark(start, index);
      matched = true;
      break;
    }
    if (matched) continue;

    // Last resort: a merged block whose source starts with this paragraph.
    for (const [source, patch] of exact) {
      if (!source.startsWith(paragraphText) || Number(patch.metadata.mergedParagraphs ?? 1) < 2) continue;
      patchParagraph(paragraphs[index]!, xml, patch.translatedText, edits, patchedNodes);
      mark(index, index);
      break;
    }
  }

  if (!edits.length) return null;
  zip.updateFile('word/document.xml', Buffer.from(applyEdits(xml, edits), 'utf8'));
  return zip.toBuffer();
}
