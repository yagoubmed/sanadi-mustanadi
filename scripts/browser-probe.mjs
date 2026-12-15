/**
 * Prepares a small public document with two named suggestions for browser QA.
 * The probe document is intentionally left in place for the reader checks.
 */
const API = process.env.API_BASE ?? 'http://localhost:4000/api';
const suffix = Date.now().toString(36);
const title = `Browser reader probe ${suffix}`;

async function login(email, password) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Login failed: ${response.status} ${await response.text()}`);
  const result = await response.json();
  return { token: result.token, user: result.user };
}

async function call(path, token, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${path}: ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

const layla = await login('layla@sanadi.local', 'Translator12345!');
const fatima = await login('fatima@sanadi.local', 'Corrector12345!');
const reviewer = await login('reviewer@sanadi.local', 'Reviewer12345!');

const text = `${title}. This paragraph verifies hover previews, named suggestions, autosave and final approval.`;
const form = new FormData();
form.append('file', new Blob([text], { type: 'text/plain' }), 'browser-probe.txt');
form.append('metadata', JSON.stringify({
  title,
  originalLanguageCode: 'en',
  keywords: ['browser-verify'],
  copyrightStatus: 'USER_OWNED',
  visibility: 'PUBLIC',
  allowOnlineRead: true,
  allowDownloadTranslations: true,
  allowAiTranslation: true,
  allowCommunityCorrections: true,
}));
const created = await call('/documents/upload', layla.token, { method: 'POST', body: form });
const documentId = created.id;

for (let attempt = 0; attempt < 60; attempt += 1) {
  const doc = await call(`/documents/${documentId}`, layla.token);
  if (doc.status === 'READY') break;
  if (doc.status === 'FAILED') throw new Error('Extraction failed');
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const tasks = await call(`/documents/${documentId}/translate`, layla.token, {
  method: 'POST',
  body: JSON.stringify({
    targetLanguageCodes: ['fr'],
    providerCode: 'gemini',
    style: 'academic',
    qualityLevel: 'standard',
    useTerminology: true,
    useTranslationMemory: true,
    idempotencyKey: `browser-${suffix}`,
  }),
});
for (let attempt = 0; attempt < 120; attempt += 1) {
  const current = await call(`/documents/${documentId}/tasks`, layla.token);
  const task = current.find((item) => item.id === tasks[0]?.id);
  if (task?.status === 'COMPLETED') break;
  if (task?.status === 'FAILED') throw new Error(`Translation failed: ${task.errorMessage}`);
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const blocks = await call(`/documents/${documentId}/blocks?language=fr`, layla.token);
const translation = blocks.translations.find((item) => item.text?.trim());
if (!translation) throw new Error('No AI translation text');

const laylaSuggestion = await call(`/translations/${translation.id}/corrections`, layla.token, {
  method: 'POST',
  body: JSON.stringify({ proposedText: `اقتراح ليلى للمتصفح ${suffix}` }),
});
await call(`/translations/${translation.id}/corrections`, fatima.token, {
  method: 'POST',
  body: JSON.stringify({ proposedText: `Suggestion Fatima navigateur ${suffix}` }),
});

console.log(JSON.stringify({
  documentId,
  title,
  translationId: translation.id,
  sourceText: blocks.blocks.find((block) => block.id === translation.sourceBlockId)?.text,
  aiText: translation.text,
  laylaSuggestionId: laylaSuggestion.id,
  tokens: {
    reviewer: reviewer.token,
    fatima: fatima.token,
    layla: layla.token,
  },
}, null, 2));
