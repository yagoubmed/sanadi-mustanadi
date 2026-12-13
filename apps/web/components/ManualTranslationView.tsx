'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, CheckCheck, Save } from 'lucide-react';
import { ApiError, endpoints, getToken, type BlockDto, type DocumentDto, type TranslationDto } from '../lib/api';
import { t, type Locale, type TranslationKey } from '../lib/i18n';
import { useToast } from './ToastProvider';

type LanguageOption = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  direction: string;
  isTargetEnabled?: boolean;
  isActive?: boolean;
};

const HEADING_TYPES = new Set(['DOCUMENT_TITLE', 'CHAPTER', 'HEADING', 'SUBHEADING']);

export function ManualTranslationView({ locale, id, initialLanguage }: { locale: Locale; id: string; initialLanguage: string }) {
  const [language, setLanguage] = useState(initialLanguage);
  const [document, setDocument] = useState<DocumentDto | null>(null);
  const [languages, setLanguages] = useState<LanguageOption[]>([]);
  const [blocks, setBlocks] = useState<BlockDto[]>([]);
  const [translations, setTranslations] = useState<TranslationDto[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savedTexts, setSavedTexts] = useState<Record<string, string>>({});
  const [onlyUntranslated, setOnlyUntranslated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);
  const [approvingBlockId, setApprovingBlockId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const notify = useToast();
  const tr = (key: TranslationKey) => t(locale, key);

  useEffect(() => {
    if (!getToken()) { window.location.href = `/${locale}/login`; return; }
    let active = true;
    Promise.all([endpoints.document(id), endpoints.languages()])
      .then(([doc, allLanguages]) => {
        if (!active) return;
        setDocument(doc);
        setLanguages(allLanguages);
        if (!language) {
          const first = allLanguages.find((item) => item.code !== doc.originalLanguage?.code
            && item.isTargetEnabled !== false && item.isActive !== false);
          if (first) setLanguage(first.code);
        }
      })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : tr('error')); });
    return () => { active = false; };
  }, [id, locale]);

  const loadTranslationRows = async (lang: string) => {
    const result = await endpoints.blocks(id, lang || undefined);
    const texts = Object.fromEntries(result.translations.map((item) => [item.sourceBlockId, item.text ?? '']));
    setBlocks(result.blocks);
    setTranslations(result.translations);
    setSavedTexts(texts);
    setDrafts(texts);
    return result;
  };

  useEffect(() => {
    if (!getToken()) return;
    let active = true;
    setError('');
    loadTranslationRows(language).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : tr('error'));
    });
    return () => { active = false; };
  }, [id, language]);

  const targetOptions = useMemo(() => languages.filter((item) => item.code !== document?.originalLanguage?.code
    && item.isTargetEnabled !== false && item.isActive !== false), [languages, document]);

  // Opening the manual workspace directly is an implicit request: the owner
  // should not have to go back and press the request button first. Creating the
  // OPEN request here also grants every translator read/correct access to the
  // document, which is what makes the workspace reachable for them.
  const ensuredRequests = useRef<Set<string>>(new Set());
  useEffect(() => {
    const doc = document;
    if (!doc?.canManage || doc.status !== 'READY' || !language) return;
    if (!targetOptions.some((item) => item.code === language)) return;
    const key = `${doc.id}:${language}`;
    if (ensuredRequests.current.has(key)) return;
    if (doc.manualRequests?.some((request) => request.targetLanguageCode === language)) {
      ensuredRequests.current.add(key);
      return;
    }
    ensuredRequests.current.add(key);
    endpoints.requestManualTranslation(doc.id, { targetLanguageCode: language })
      .then(() => endpoints.document(doc.id))
      .then((fresh) => setDocument(fresh))
      .catch(() => { ensuredRequests.current.delete(key); });
  }, [document, language, targetOptions]);
  const targetDirection = languages.find((item) => item.code === language)?.direction ?? (language === 'ar' ? 'rtl' : 'ltr');
  const translationByBlock = useMemo(() => new Map(translations.map((item) => [item.sourceBlockId, item])), [translations]);
  const editableBlocks = useMemo(
    () => blocks.filter((block) => block.isTranslatable !== false && block.type !== 'IMAGE' && Boolean(block.text?.trim())),
    [blocks],
  );
  const visibleBlocks = onlyUntranslated
    ? editableBlocks.filter((block) => !(drafts[block.id] ?? '').trim())
    : editableBlocks;
  const filledCount = editableBlocks.filter((block) => (drafts[block.id] ?? '').trim()).length;
  const changedCount = editableBlocks.filter((block) => (drafts[block.id] ?? '') !== (savedTexts[block.id] ?? '')).length;

  const save = async () => {
    if (!language || document?.canTranslate === false) return;
    const items = editableBlocks
      .filter((block) => (drafts[block.id] ?? '') !== (savedTexts[block.id] ?? ''))
      .map((block) => ({ sourceBlockId: block.id, text: drafts[block.id] ?? '' }));
    if (items.length === 0) { notify(tr('noManualChanges'), 'info'); return; }
    setSaving(true);
    setError('');
    try {
      const result = await endpoints.saveManualTranslations(id, { targetLanguageCode: language, items });
      notify(`${tr('manualSaved')} ${result.saved}`, 'success');
      await loadTranslationRows(language);
    } catch (err) {
      const message = err instanceof ApiError ? `${err.status}: ${err.message}`
        : err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const approveBlock = async (block: BlockDto) => {
    if (!language || document?.canTranslate === false) return;
    const text = (drafts[block.id] ?? '').trim();
    const existing = translationByBlock.get(block.id);
    if (!text) {
      notify(tr('translationTextRequired'), 'info');
      return;
    }
    const changed = (drafts[block.id] ?? '') !== (savedTexts[block.id] ?? '');
    if (!changed && existing?.status === 'APPROVED') {
      notify(tr('alreadyApproved'), 'info');
      return;
    }
    setApprovingBlockId(block.id);
    setError('');
    try {
      if (changed || !existing) {
        await endpoints.saveManualTranslations(id, {
          targetLanguageCode: language,
          items: [{ sourceBlockId: block.id, text }],
        });
      } else {
        await endpoints.approveManualTranslation(existing.id);
      }
      notify(tr('manualApproved'), 'success');
      await loadTranslationRows(language);
    } catch (err) {
      const message = err instanceof ApiError ? `${err.status}: ${err.message}`
        : err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setApprovingBlockId(null);
    }
  };

  const approveAll = async () => {
    if (!language || document?.canTranslate === false) return;
    const items = editableBlocks
      .map((block) => ({ sourceBlockId: block.id, text: (drafts[block.id] ?? '').trim() }))
      .filter((item) => Boolean(item.text));
    if (items.length === 0) {
      notify(tr('translationTextRequired'), 'info');
      return;
    }
    setApprovingAll(true);
    setError('');
    try {
      const result = await endpoints.approveAllManualTranslations(id, { targetLanguageCode: language, items });
      if (result.approved > 0) notify(`${tr('allAccepted')} ${result.approved}`, 'success');
      else notify(tr('noTranslationsToAccept'), 'info');
      await loadTranslationRows(language);
    } catch (err) {
      const message = err instanceof ApiError ? `${err.status}: ${err.message}`
        : err instanceof Error ? err.message : tr('error');
      setError(message);
      notify(message, 'error');
    } finally {
      setApprovingAll(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Link href={`/${locale}/documents/${id}`} className="btn-secondary text-xs"><ArrowLeft size={14} /> {tr('back')}</Link>
        <h1 className="text-xl font-bold text-navy-900">{tr('manualTranslation')}</h1>
        {document && <span className="text-sm text-slate-500">{document.title}</span>}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <select className="input max-w-[180px]" value={language} onChange={(event) => { setLanguage(event.target.value); setOnlyUntranslated(false); }}>
            <option value="">{tr('chooseTargetLanguage')}</option>
            {targetOptions.map((item) => <option key={item.code} value={item.code}>{locale === 'ar' ? item.nameAr : item.nameEn}</option>)}
          </select>
          <button className="btn-secondary text-xs" onClick={() => setOnlyUntranslated(!onlyUntranslated)}>
            {onlyUntranslated ? <Check size={14} /> : null} {tr('onlyUntranslated')}
          </button>
          <button
            className="btn-secondary flex items-center gap-1 text-xs"
            onClick={approveAll}
            disabled={approvingAll || saving || !language || document?.canTranslate === false || filledCount === 0}
          >
            <CheckCheck size={14} /> {approvingAll ? tr('loading') : tr('acceptAllTranslations')}
          </button>
          <button className="btn-primary flex items-center gap-1 text-xs" onClick={save} disabled={saving || approvingAll || !language || document?.canTranslate === false || changedCount === 0}>
            <Save size={14} /> {saving ? tr('loading') : `${tr('saveTranslations')}${changedCount ? ` (${changedCount})` : ''}`}
          </button>
        </div>
      </div>

      <p className="mb-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-800">{tr('manualTranslationHint')}</p>
      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {document?.canTranslate === false ? (
        <div className="card p-8 text-center text-sm text-slate-500">{tr('translationNotAllowed')}</div>
      ) : (
        <>
          {language && (
            <div className="mb-4 flex items-center gap-3 text-xs text-slate-600">
              <span>{filledCount} / {editableBlocks.length} {tr('translatedProgress')}</span>
              {changedCount > 0 && <span className="chip bg-amber-50 text-amber-800">{changedCount}</span>}
            </div>
          )}

          {!language ? (
            <div className="card p-8 text-center text-sm text-slate-500">{tr('chooseTargetLanguage')}</div>
          ) : (
            <div className="card overflow-hidden">
              <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                <div className="p-3">{tr('sourceText')}</div>
                <div className="p-3">{tr('translationText')}</div>
              </div>
              {visibleBlocks.length === 0 && <p className="p-8 text-center text-sm text-slate-500">{tr('emptyState')}</p>}
              {visibleBlocks.map((block) => {
                const existing = translationByBlock.get(block.id);
                const changed = (drafts[block.id] ?? '') !== (savedTexts[block.id] ?? '');
                const isHeading = HEADING_TYPES.has(block.type);
                return (
                  <div key={block.id} className="grid grid-cols-2 items-start divide-x divide-slate-200 border-b border-slate-100 last:border-b-0">
                    <div className="p-3">
                      <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-brand-600">
                        {isHeading ? tr('headingLabel') : tr('paragraphLabel')}
                      </div>
                      <p dir={document?.originalLanguage?.code === 'ar' ? 'rtl' : 'ltr'}
                        className={`whitespace-pre-wrap break-words leading-7 text-slate-700 ${isHeading ? 'font-semibold' : ''}`}
                        style={{ overflowWrap: 'anywhere', fontSize: isHeading ? undefined : '0.95rem' }}>
                        {block.text}
                      </p>
                    </div>
                    <div className="p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                          {existing?.status && (
                            <span className={`chip ${existing.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                              {existing.status === 'APPROVED' ? tr('approved') : tr('pending')}
                            </span>
                          )}
                          {changed && <span className="chip bg-amber-50 text-amber-800">{tr('pending')}</span>}
                        </div>
                        {Boolean((drafts[block.id] ?? '').trim() || existing?.text) && (
                          <button
                            type="button"
                            className={`${existing?.status === 'APPROVED' && !changed ? 'btn-secondary' : 'btn-primary'} flex items-center gap-1 px-2 py-1 text-[10px]`}
                            disabled={approvingBlockId === block.id || saving}
                            onClick={() => approveBlock(block)}
                            aria-label={`${tr('acceptManualTranslation')} ${block.id}`}
                          >
                            <Check size={12} /> {tr('acceptManualTranslation')}
                          </button>
                        )}
                      </div>
                      <textarea
                        aria-label={`${tr('translationText')} ${block.id}`}
                        className="input min-h-[96px] w-full resize-y leading-7"
                        dir={targetDirection}
                        value={drafts[block.id] ?? ''}
                        placeholder={tr('translationText')}
                        onChange={(event) => setDrafts((current) => ({ ...current, [block.id]: event.target.value }))}
                      />
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                        {existing?.credit && <span>{existing.credit}</span>}
                        {existing?.origin && <span className="chip">{existing.origin}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
