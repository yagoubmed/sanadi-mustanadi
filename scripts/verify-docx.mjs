const API = process.env.API_BASE_URL || 'http://localhost:4000/api';
const DOCUMENT_ID = process.env.DOCUMENT_ID || 'cmwzg3thn0043qn01vi5reqk2';

const login = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@sanadi.local', password: 'Admin12345!' }),
});
if (!login.ok) throw new Error(`login failed: ${login.status} ${await login.text()}`);
const { token } = await login.json();
const headers = { authorization: `Bearer ${token}` };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let doc;
for (let attempt = 0; attempt < 120; attempt += 1) {
  const response = await fetch(`${API}/documents/${DOCUMENT_ID}`, { headers });
  if (!response.ok) throw new Error(`document fetch failed: ${response.status} ${await response.text()}`);
  doc = await response.json();
  if (doc.status === 'READY' || doc.status === 'FAILED') break;
  await sleep(5000);
}
if (doc?.status !== 'READY') throw new Error(`document did not become READY: ${doc?.status ?? 'unknown'} ${doc?.errorMessage ?? ''}`);
const blocksResponse = await fetch(`${API}/documents/${DOCUMENT_ID}/blocks?languageCode=ar`, { headers });
if (!blocksResponse.ok) throw new Error(`blocks fetch failed: ${blocksResponse.status} ${await blocksResponse.text()}`);
const blocks = (await blocksResponse.json()).blocks ?? [];

const counts = {
  status: doc.status,
  blocks: blocks.length,
  frames: blocks.filter((block) => block.metadata?.source === 'docx-textbox').length,
  images: blocks.filter((block) => block.type === 'IMAGE' && block.metadata?.source === 'docx-image').length,
  linkedImages: blocks.filter((block) => block.type === 'IMAGE' && block.metadata?.visualElementId).length,
  tables: blocks.filter((block) => block.type === 'TABLE' && block.metadata?.source === 'docx-table').length,
  imageOcrCaptions: blocks.filter((block) => block.metadata?.source === 'embedded-image-ocr').length,
  visuals: doc.visualElements?.length ?? 0,
  unsupportedVisuals: doc.visualElements?.filter((visual) => visual.status === 'UNSUPPORTED_FORMAT').length ?? 0,
  extraction: doc.extractionMetadata,
};
const sampleImage = blocks.find((block) => block.type === 'IMAGE' && typeof block.metadata?.visualElementId === 'string');
let inlineImage;
if (sampleImage) {
  const urlResponse = await fetch(`${API}/documents/${DOCUMENT_ID}/visuals/${sampleImage.metadata.visualElementId}/url`, { headers });
  if (!urlResponse.ok) throw new Error(`visual URL failed: ${urlResponse.status} ${await urlResponse.text()}`);
  const signed = await urlResponse.json();
  const imageResponse = await fetch(signed.url);
  inlineImage = {
    fileName: sampleImage.metadata.fileName,
    visualId: sampleImage.metadata.visualElementId,
    signedUrlStatus: imageResponse.status,
    contentType: imageResponse.headers.get('content-type'),
    bytes: (await imageResponse.arrayBuffer()).byteLength,
    disposition: imageResponse.headers.get('content-disposition'),
  };
}
const sampleFrame = blocks.find((block) => block.metadata?.source === 'docx-textbox');
console.log(JSON.stringify({ ...counts, inlineImage, sampleFrame: sampleFrame?.metadata }, null, 2));
