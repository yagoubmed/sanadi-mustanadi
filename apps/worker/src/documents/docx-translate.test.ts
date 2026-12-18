import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import { translateDocxInPlace, type DocxTranslationPatch } from './docx-translate';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AF+gX9kAAAAAElFTkSuQmCC',
  'base64',
);

function buildDocx(): Buffer {
  const documentXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter One</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>Body text with image</w:t></w:r>
      <w:r><w:drawing><wp:inline distT="0"><wp:extent cx="914400" cy="457200"/>
        <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
      </wp:inline></w:drawing></w:r>
      <mc:AlternateContent>
        <mc:Choice Requires="wps"><w:drawing><wp:anchor allowOverlap="1">
          <wp:positionH relativeFrom="page"><wp:posOffset>457200</wp:posOffset></wp:positionH>
          <wp:positionV relativeFrom="page"><wp:posOffset>914400</wp:posOffset></wp:positionV>
          <wp:extent cx="720000" cy="360000"/>
          <a:graphic><a:graphicData><wps:wsp><wps:spPr><a:xfrm><a:ext cx="720000" cy="360000"/></a:xfrm><a:ln/></wps:spPr>
            <wps:txbx><w:txbxContent><w:p><w:r><w:t>Frame line</w:t></w:r></w:p></w:txbxContent></wps:txbx>
          </wps:wsp></a:graphicData></a:graphic>
        </wp:anchor></w:drawing></mc:Choice>
        <mc:Fallback><w:pict><v:shape style="width:56.7pt;height:28.3pt"><v:textbox><w:txbxContent>
          <w:p><w:r><w:t>DUPLICATE FALLBACK</w:t></w:r></w:p>
        </w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback>
      </mc:AlternateContent>
    </w:p>
    <w:tbl>
      <w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>
      <w:tr><w:tc><w:p><w:r><w:t>Cell A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cell B</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Cell C</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cell D</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/></w:sectPr>
  </w:body>
</w:document>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'));
  zip.addFile('_rels/.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'));
  zip.addFile('word/document.xml', Buffer.from(documentXml, 'utf8'));
  zip.addFile('word/_rels/document.xml.rels', Buffer.from(relsXml, 'utf8'));
  zip.addFile('word/media/image1.png', PNG_1PX);
  return zip.toBuffer();
}

const patch = (blockId: string, sourceText: string, translatedText: string): DocxTranslationPatch => ({
  blockId, sourceText, translatedText, metadata: {},
});

describe('translateDocxInPlace', () => {
  it('patches only text nodes and preserves the original media and structure', () => {
    const original = buildDocx();
    const patched = translateDocxInPlace(original, [
      patch('a', 'Chapter One', 'الفصل الأول'),
      patch('b', 'Body text with image', 'نص مع صورة'),
      patch('c', 'Frame line', 'سطر الإطار'),
      patch('t', 'Cell A | Cell B\nCell C | Cell D', 'خلية أ | خلية ب\nخلية ج | خلية د'),
    ]);
    expect(patched).not.toBeNull();
    const sourceZip = new AdmZip(original);
    const resultZip = new AdmZip(patched!);
    expect(resultZip.readFile('word/media/image1.png')).toEqual(sourceZip.readFile('word/media/image1.png'));
    const xml = resultZip.readAsText('word/document.xml');
    expect(xml).toContain('الفصل الأول');
    expect(xml).toContain('نص مع صورة');
    expect(xml).toContain('سطر الإطار');
    expect(xml).toContain('خلية أ');
    expect(xml).toContain('DUPLICATE FALLBACK');
    expect(xml).not.toContain('Chapter One');
    expect(xml).not.toContain('Cell A');
    // Arabic paragraphs get RTL direction without rebuilding the document.
    expect(xml).toMatch(/<w:bidi\/>/);
    // Drawing and page geometry are untouched.
    expect(xml).toContain('<wp:extent cx="914400" cy="457200"/>');
  });

  it('returns null when no patch matches or the file is not a DOCX', () => {
    expect(translateDocxInPlace(buildDocx(), [patch('x', 'missing', 'غائب')])).toBeNull();
    expect(translateDocxInPlace(Buffer.from('not a zip'), [patch('x', 'a', 'ب')])).toBeNull();
  });
});
