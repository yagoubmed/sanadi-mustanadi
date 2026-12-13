/**
 * End-to-end check for the reorganized reader workflow:
 * upload → AI request → paragraph suggestions → final approval → library pair.
 * Creates and deletes its own probe document.
 */
const API = process.env.API_BASE ?? 'http://localhost:4000/api';
const suffix = Date.now().toString(36);
const title = `Workflow probe ${suffix}`;

async function login(email, password) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Login failed for ${email}: ${response.status} ${await response.text()}`);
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
  return { status: response.status, body };
}

async function expectOk(result, label) {
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`${label}: ${result.status} ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

async function waitFor(check, label, attempts = 120, delayMs = 1000) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const layla = await login('layla@sanadi.local', 'Translator12345!');
const fatima = await login('fatima@sanadi.local', 'Corrector12345!');
const reviewer = await login('reviewer@sanadi.local', 'Reviewer12345!');
const admin = await login('admin@sanadi.local', 'Admin12345!');

const metadata = {
  title,
  originalLanguageCode: 'en',
  keywords: ['workflow-verify'],
  copyrightStatus: 'USER_OWNED',
  visibility: 'PUBLIC',
  allowOnlineRead: true,
  allowDownloadTranslations: true,
  allowAiTranslation: true,
  allowCommunityCorrections: true,
};
const form = new FormData();
form.append('file', new Blob([`${title}. This single paragraph verifies the complete SANADI reader workflow.\n`], { type: 'text/plain' }), 'workflow-probe.txt');
form.append('metadata', JSON.stringify(metadata));
const created = await expectOk(await call('/documents/upload', layla.token, { method: 'POST', body: form }), 'upload');
const documentId = created.id;

try {
  const ready = await waitFor(async () => {
    const doc = await call(`/documents/${documentId}`, layla.token);
    return doc.body?.status === 'READY' ? doc.body : doc.body?.status === 'FAILED' ? (() => { throw new Error('Extraction failed'); })() : null;
  }, 'extraction');

  const tasks = await expectOk(await call(`/documents/${documentId}/translate`, layla.token, {
    method: 'POST',
    body: JSON.stringify({
      targetLanguageCodes: ['fr'],
      providerCode: 'gemini',
      style: 'academic',
      qualityLevel: 'standard',
      useTerminology: true,
      useTranslationMemory: true,
      idempotencyKey: `workflow-${suffix}`,
    }),
  }), 'translation request');
  const taskId = tasks[0]?.id;
  if (!taskId) throw new Error('No translation task was created');

  await waitFor(async () => {
    const fresh = await call(`/documents/${documentId}/tasks`, layla.token);
    const task = fresh.body?.find((item) => item.id === taskId);
    if (task?.status === 'FAILED') throw new Error(`Translation failed: ${task.errorMessage}`);
    return task?.status === 'COMPLETED' ? task : null;
  }, 'translation task');

  const blocks = await expectOk(await call(`/documents/${documentId}/blocks?language=fr`, layla.token), 'blocks');
  const translation = blocks.translations.find((item) => item.text?.trim());
  if (!translation) throw new Error('No AI translation text was produced');

  const laylaSuggestion = await expectOk(await call(`/translations/${translation.id}/corrections`, layla.token, {
    method: 'POST',
    body: JSON.stringify({ proposedText: `اقتراح ليلى ${suffix}` }),
  }), 'Layla suggestion');
  const fatimaSuggestion = await expectOk(await call(`/translations/${translation.id}/corrections`, fatima.token, {
    method: 'POST',
    body: JSON.stringify({ proposedText: `Suggestion de Fatima ${suffix}` }),
  }), 'Fatima suggestion');

  const suggestions = await expectOk(await call(`/translations/${translation.id}/corrections`, layla.token), 'suggestions list');
  const names = suggestions.map((item) => item.proposedBy?.displayName).filter(Boolean);
  if (names.length < 2) throw new Error(`Expected several named suggestions, got ${JSON.stringify(suggestions)}`);

  await expectOk(await call(`/corrections/${laylaSuggestion.id}/accept`, reviewer.token, { method: 'POST' }), 'approval');
  const after = await expectOk(await call(`/documents/${documentId}/blocks?language=fr`, layla.token), 'approved blocks');
  const approved = after.translations.find((item) => item.id === translation.id);
  if (approved?.status !== 'APPROVED' || approved.text !== laylaSuggestion.proposedText) {
    throw new Error(`Accepted text is not canonical: ${JSON.stringify(approved)}`);
  }

  const lateSuggestion = await call(`/translations/${translation.id}/corrections`, layla.token, {
    method: 'POST',
    body: JSON.stringify({ proposedText: 'Too late' }),
  });
  if (lateSuggestion.status < 400) throw new Error('Suggestions were still accepted after approval');

  // The probe may extract more than one translatable block. Approve the rest
  // through the documented admin override so the language is genuinely complete.
  const all = await expectOk(await call(`/documents/${documentId}/translations?language=fr`, layla.token), 'all translations');
  for (const item of all.filter((entry) => entry.status !== 'APPROVED')) {
    await expectOk(await call(`/translations/${item.id}/approve`, admin.token, {
      method: 'POST',
      body: JSON.stringify({ override: { reason: 'workflow verification' } }),
    }), `admin approval ${item.id}`);
  }

  const rewrite = await expectOk(await call(`/documents/${documentId}/manual-translation`, layla.token, {
    method: 'POST',
    body: JSON.stringify({
      targetLanguageCode: 'fr',
      items: [{ sourceBlockId: translation.sourceBlockId, text: 'Manual rewrite after approval' }],
    }),
  }), 'manual rewrite attempt');
  if (rewrite.saved !== 0) throw new Error('Manual workspace reopened an approved paragraph');

  const library = await expectOk(await call(`/library/search?q=${encodeURIComponent(title)}`, layla.token), 'library search');
  const card = library.items.find((item) => item.id === documentId);
  if (!card?.preview || card.preview.translatedText !== laylaSuggestion.proposedText) {
    throw new Error(`Completed pair missing from library: ${JSON.stringify(card)}`);
  }

  console.log(JSON.stringify({
    WORKFLOW_VERIFY: 'PASS',
    documentId,
    title: ready.title,
    aiText: translation.text,
    suggestionAuthors: names,
    approvedText: approved.text,
    libraryPreview: card.preview,
    lateSuggestionStatus: lateSuggestion.status,
    manualRewriteSaved: rewrite.saved,
  }, null, 2));
} finally {
  await call(`/documents/${documentId}`, layla.token, { method: 'DELETE' });
}
