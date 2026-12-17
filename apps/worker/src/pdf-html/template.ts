export type PdfSegment = {
  type: string;
  source: string;
  translated: string | null;
  translatable: boolean;
  metadata: Record<string, unknown>;
  /** Inline raster image for IMAGE blocks. EMF/WMF are not renderable by Chromium. */
  image?: {
    dataUri: string;
    fileName?: string;
    width?: number;
  };
};

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isRtlLang(code: string): boolean {
  return ['ar', 'he', 'fa', 'ur'].includes((code.toLowerCase().split('-')[0] ?? ''));
}

export function buildPdfHtml(opts: {
  title: string;
  languageCode: string;
  segments: PdfSegment[];
  bilingual: boolean;
}): string {
  const rtl = isRtlLang(opts.languageCode);
  const dir = rtl ? 'rtl' : 'ltr';
  const bodyFont = rtl
    ? "'Noto Naskh Arabic', 'Amiri', 'DejaVu Sans', Arial, sans-serif"
    : "'DejaVu Sans', Arial, sans-serif";
  const parts: string[] = [];
  parts.push('<!doctype html><html lang="' + esc(opts.languageCode) + '" dir="' + dir + '"><head><meta charset="utf-8"/>');
  parts.push('<style>');
  parts.push('@page{margin:18mm 16mm;}');
  parts.push('body{font-family:' + bodyFont + ';font-size:12pt;line-height:1.8;color:#111;word-wrap:break-word;direction:' + dir + ';text-align:' + (rtl ? 'right' : 'left') + ';}');
  parts.push('h1,h2,h3{font-weight:700;line-height:1.4;margin:0.8em 0 0.35em;}');
  parts.push('h1{font-size:20pt;} h2{font-size:16pt;} h3{font-size:14pt;}');
  parts.push('.src{color:#555;font-size:10pt;margin-bottom:4px;}');
  parts.push('.para{margin:0.45em 0;white-space:pre-wrap;}');
  parts.push('.frame{border:1px solid #bbb;background:#fafafa;padding:8px;margin:8px 0;}');
  parts.push('.table-wrap{overflow-x:auto;margin:8px 0;}');
  parts.push('table{border-collapse:collapse;width:100%;}');
  parts.push('td,th{border:1px solid #999;padding:4px 6px;vertical-align:top;font-size:10.5pt;}');
  parts.push('th{background:#f0f0f0;font-weight:600;}');
  parts.push('.figure{page-break-inside:avoid;margin:10px 0;text-align:center;}');
  parts.push('.img{max-width:100%;height:auto;display:block;margin:8px auto;}');
  parts.push('.figcap{font-size:9pt;color:#555;text-align:center;margin-top:4px;}');
  parts.push('</style></head><body>');
  parts.push('<h1>' + esc(opts.title || '') + '</h1>');
  for (const seg of opts.segments) {
    const meta = seg.metadata as Record<string, unknown>;
    const breakBefore = meta?.pageBreakBefore === true;
    if (seg.type === 'IMAGE') {
      // Keep figures where the source placed them. Chromium cannot decode EMF/WMF,
      // so only raster formats that were extracted as renderable visuals are embedded.
      if (seg.image?.dataUri) {
        const widthAttr = seg.image.width ? ' width="' + seg.image.width + '"' : '';
        const caption = seg.image.fileName
          ? '<div class="figcap">' + esc(seg.image.fileName) + '</div>'
          : '';
        parts.push(
          '<div class="figure"' + (breakBefore ? ' style="page-break-before:always"' : '') + '>'
          + '<img class="img"' + widthAttr + ' src="' + seg.image.dataUri + '" alt="' + esc(seg.image.fileName ?? 'image') + '"/>'
          + caption + '</div>',
        );
      }
      continue;
    }
    const text = seg.translated ?? '';
    if (!text || !text.trim()) continue;
    if (opts.bilingual && seg.source && seg.source.trim()) {
      parts.push('<div class="src">' + esc(seg.source) + '</div>');
    }
    const framed = meta?.source === 'docx-textbox';
    const open = framed ? '<div class="frame">' : '';
    const close = framed ? '</div>' : '';
    if (seg.type === 'TABLE') {
      const raw = text;
      const rows = raw.split(/\r?\n/).map((l) => l.split('|').map((c) => c.trim())).filter((r) => r.some(Boolean));
      parts.push(open + '<div class="table-wrap"><table>');
      rows.forEach((r, i) => {
        parts.push('<tr>');
        r.forEach((c) => {
          if (i === 0) parts.push('<th>' + esc(c) + '</th>');
          else parts.push('<td>' + esc(c) + '</td>');
        });
        parts.push('</tr>');
      });
      parts.push('</table></div>' + close);
      continue;
    }
    if (seg.type === 'DOCUMENT_TITLE') {
      parts.push(open + '<h1 class="para">' + esc(text) + '</h1>' + close);
    } else if (seg.type === 'CHAPTER' || seg.type === 'HEADING') {
      parts.push(open + '<h2 class="para">' + esc(text) + '</h2>' + close);
    } else if (seg.type === 'SUBHEADING') {
      parts.push(open + '<h3 class="para">' + esc(text) + '</h3>' + close);
    } else if (seg.type === 'LIST') {
      const items = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      parts.push(open + '<ul>' + items.map((it) => '<li>' + esc(it) + '</li>').join('') + '</ul>' + close);
    } else {
      parts.push(open + '<p class="para">' + esc(text) + '</p>' + close);
    }
  }
  parts.push('</body></html>');
  return parts.join('\n');
}
