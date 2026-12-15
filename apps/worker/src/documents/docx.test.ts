import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import { extractRawText } from './parse';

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
  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
  xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter One</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>Body text with image</w:t></w:r>
      <w:r><w:drawing><wp:inline distT="0"><wp:extent cx="914400" cy="457200"/>
        <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
      </wp:inline></w:drawing></w:r>
      <w:r><w:drawing><wp:inline distT="0"><wp:extent cx="457200" cy="457200"/>
        <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId2"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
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
    <w:p><w:r><w:br w:type="page"/></w:r></w:p>
    <w:p><w:r><w:t>Second page body</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>
      <w:tr><w:tc><w:p><w:r><w:t>Cell A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cell B</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Cell C</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cell D</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/>
    </w:sectPr>
  </w:body>
</w:document>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/>
</Relationships>`;
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'));
  zip.addFile('_rels/.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'));
  zip.addFile('word/document.xml', Buffer.from(documentXml, 'utf8'));
  zip.addFile('word/_rels/document.xml.rels', Buffer.from(relsXml, 'utf8'));
  zip.addFile('word/media/image1.png', PNG_1PX);
  zip.addFile('word/media/image2.png', PNG_1PX);
  return zip.toBuffer();
}

describe('structured DOCX extraction', () => {
  it('preserves text boxes, embedded raster images and tables', async () => {
    const result = await extractRawText(buildDocx(), '.docx');
    expect(result.blocks).toBeDefined();
    const blocks = result.blocks ?? [];

    expect(blocks.find((block) => block.type === 'CHAPTER')?.text).toBe('Chapter One');
    expect(blocks.find((block) => block.type === 'PARAGRAPH')?.text).toBe('Body text with image');

    const frame = blocks.find((block) => block.metadata.source === 'docx-textbox');
    expect(frame?.text).toBe('Frame line');
    expect(frame?.metadata.frame).toMatchObject({
      widthPt: 56.7,
      heightPt: 28.3,
      leftPt: 36,
      topPt: 72,
      bordered: true,
      textBox: true,
    });
    expect(result.text).not.toContain('DUPLICATE FALLBACK');

    const images = blocks.filter((block) => block.type === 'IMAGE');
    expect(images).toHaveLength(2);
    expect(images[0]?.metadata).toMatchObject({ source: 'docx-image', imageIndex: 1, fileName: 'image1.png' });
    expect(images[1]?.metadata).toMatchObject({ source: 'docx-image', imageIndex: 2, fileName: 'image2.png' });
    expect(images.every((image) => image.isTranslatable === false)).toBe(true);
    expect(result.images).toHaveLength(2);
    expect(result.images.map((image) => image.name)).toEqual(['image1.png', 'image2.png']);
    expect(result.images.every((image) => image.data.equals(PNG_1PX))).toBe(true);

    const table = blocks.find((block) => block.type === 'TABLE');
    expect(table?.metadata).toMatchObject({
      source: 'docx-table',
      rowCount: 2,
      columnCount: 2,
      rows: [['Cell A', 'Cell B'], ['Cell C', 'Cell D']],
    });
  });

  it('keeps page breaks and the original page geometry', async () => {
    const result = await extractRawText(buildDocx(), '.docx');
    const blocks = result.blocks ?? [];

    const secondPage = blocks.find((block) => block.text === 'Second page body');
    expect(secondPage?.metadata.pageBreakBefore).toBe(true);
    expect(blocks[0]?.metadata.pageSetup).toMatchObject({
      widthTwips: 11906,
      heightTwips: 16838,
      orientation: 'portrait',
      margin: { top: 1440, right: 1800, bottom: 1440, left: 1800 },
    });
  });
});
