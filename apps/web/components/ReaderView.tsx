'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Columns2, Eye, EyeOff, FileCode2, FileText, MessageSquareWarning, Minus, PenLine, Plus, Star } from 'lucide-react';
import { ApiError, api, endpoints, getToken, type BlockDto, type CorrectionDto, type TranslationDto, type VisualElementDto } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { buildTranslationCredit, orderedTranslationLanguages } from '@sanadi/shared';
import { LatexWorkspace } from './LatexWorkspace';
import { useToast } from './ToastProvider';

type Mode = 'original' | 'translated' | 'parallel';

const DEFAULT_SCORES = {
  accuracy: 5, grammar: 5, readability: 5, terminology: 5, contextPreservation: 5, completeness: 5,
};

interface FrameMetadata {
  frameId: string;
  widthPt?: number;
  heightPt?: number;
  leftPt?: number;
  topPt?: number;
}


function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function frameFor(block: BlockDto): FrameMetadata | null {
  const metadata = asRecord(block.metadata);
  const frame = asRecord(metadata.frame);
  return typeof frame.frameId === 'string'
    ? {
      frameId: frame.frameId,
      ...(typeof frame.widthPt === 'number' ? { widthPt: frame.widthPt } : {}),
      ...(typeof frame.heightPt === 'number' ? { heightPt: frame.heightPt } : {}),
      ...(typeof frame.leftPt === 'number' ? { leftPt: frame.leftPt } : {}),
      ...(typeof frame.topPt === 'number' ? { topPt: frame.topPt } : {}),
    }
    : metadata.source === 'docx-textbox' && typeof metadata.frameId === 'string'
      ? { frameId: metadata.frameId as string }
      : null;
}

function frameStyle(frame: FrameMetadata): CSSProperties {
  return {
    boxSizing: 'border-box',
    maxWidth: '100%',
    ...(frame.widthPt ? { width: `min(100%, ${Math.max(80, frame.widthPt)}pt)` } : {}),
    ...(frame.heightPt ? {
      minHeight: `${Math.max(24, frame.heightPt)}pt`,
      maxHeight: `${Math.max(60, frame.heightPt * 2)}pt`,
    } : {}),
    ...(frame.leftPt && frame.leftPt > 0 ? { marginInlineStart: `${frame.leftPt}pt` } : {}),
  };
}

function tableRows(text: string, metadata: Record<string, unknown>): string[][] {
  const stored = metadata.rows;
  if (Array.isArray(stored) && stored.every((row) => Array.isArray(row))) {
    return (stored as unknown[][]).map((row) => row.map((cell) => String(cell ?? '')));
  }
  return text.split('\n').map((line) => line.split('|').map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

export function ReaderView({ locale, id, initialLanguage, isLatexDocument = false }: { locale: Locale; id: string; initialLanguage: string; isLatexDocument?: boolean }) {
  const readingRecorded = useRef<string | null>(null);
  const [language, setLanguage] = useState(initialLanguage);
  const [showLatex, setShowLatex] = useState(false);
  const [blocks, setBlocks] = useState<BlockDto[]>([]);
  const [translations, setTranslations] = useState<TranslationDto[]>([]);
  const [languages, setLanguages] = useState<{ code: string; nameEn: string; nameAr: string }[]>([]);
  const [visuals, setVisuals] = useState<VisualElementDto[]>([]);
  const [visualUrls, setVisualUrls] = useState<Record<string, string>>({});
  const [permissions, setPermissions] = useState<string[]>([]);
  const [role, setRole] = useState('');
  const [mode, setMode] = useState<Mode>(initialLanguage ? 'parallel' : 'original');
  const [selected, setSelected] = useState<string | null>(null);
  const [fontSize, setFontSize] = useState(16);
  const [dark, setDark] = useState(false);
  const [scores, setScores] = useState<Record<string, number>>(DEFAULT_SCORES);
  const [comment, setComment] = useState('');
  const [correction, setCorrection] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [myCorrection, setMyCorrection] = useState<CorrectionDto | null>(null);
  const [suggestions, setSuggestions] = useState<CorrectionDto[]>([]);
  const [myUserId, setMyUserId] = useState('');
  const [correctionLoading, setCorrectionLoading] = useState(false);
  const [autosaveState, setAutosaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [revealedParallel, setRevealedParallel] = useState<Record<string, boolean>>({});

  const [report, setReport] = useState({ severity: 'MAJOR', reason: '' });
  const [canTranslate, setCanTranslate] = useState(false);
  const [documentOwnerId, setDocumentOwnerId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);
  const draftRef = useRef('');
  const reasonRef = useRef('');
  const myCorrectionRef = useRef<CorrectionDto | null>(null);
  const dirtyRef = useRef(false);
  const lockedRef = useRef(false);
  const trRef = useRef(tr);
  trRef.current = tr;
  const creditFor = (translation: TranslationDto) => buildTranslationCredit({
    translatorName: translation.translatorName,
    provider: translation.provider,
    model: translation.model,
    origin: translation.origin,
  }, locale);
  const loadVisuals = async () => {
    const document = await endpoints.document(id);
    setVisuals(document.visualElements ?? []);
    setCanTranslate(Boolean(document.canTranslate));
    setDocumentOwnerId(document.ownerId ?? document.owner?.id ?? '');
  };
  const canReviewVisual = role === 'ADMIN' || permissions.includes('translation:review');
  // A manual translation request lets the document owner approve one suggestion
  // per paragraph even when their account does not carry the reviewer role.
  const canApproveSuggestion = role === 'ADMIN'
    || permissions.includes('translation:approve')
    || Boolean(myUserId && documentOwnerId === myUserId);

  useEffect(() => {
    endpoints.languages().then(setLanguages).catch(() => undefined);
    loadVisuals().catch(() => undefined);
    endpoints.me().then((me) => {
      setPermissions(me.permissions ?? []);
      setRole(me.role);
      setMyUserId(me.id);
    }).catch(() => undefined);
  }, [id]);

  useEffect(() => {
    endpoints.blocks(id, language || undefined)
      .then((result) => { setBlocks(result.blocks); setTranslations(result.translations); })
      .catch((err) => setError(err instanceof Error ? err.message : tr('error')));
  }, [id, language]);

  // Record reading once per document/language (powers dashboard "Reading history").
  useEffect(() => {
    const key = `${id}:${language || 'original'}`;
    if (!id || readingRecorded.current === key) return;
    readingRecorded.current = key;
    api(`/documents/${id}/reading`, { method: 'POST', body: JSON.stringify({ language: language || undefined, progress: 0 }) }).catch(() => undefined);
  }, [id, language]);


  // Only image blocks need signed inline URLs; the visual-analysis sidebar does not.
  useEffect(() => {
    const visualIds = [...new Set(blocks
      .map((block) => asRecord(block.metadata).visualElementId)
      .filter((value): value is string => typeof value === 'string' && Boolean(value)))];
    setVisualUrls({});
    void Promise.all(visualIds.map(async (visualId) => {
      try {
        const result = await endpoints.visualUrl(id, visualId);
        return [visualId, result.url] as const;
      } catch {
        return null;
      }
    })).then((signed) => {
      setVisualUrls(Object.fromEntries(signed.filter((entry): entry is readonly [string, string] => Boolean(entry))));
    });
  }, [blocks, id]);

  const translationByBlock = useMemo(() => new Map(translations.map((t) => [t.sourceBlockId, t])), [translations]);
  const headings = blocks.filter((b) => ['CHAPTER', 'HEADING', 'SUBHEADING'].includes(b.type));
  const blockNumbers = useMemo(() => new Map(blocks.map((block, index) => [block.id, index + 1])), [blocks]);
  const blockLabel = (block: BlockDto) => `${['CHAPTER', 'HEADING', 'SUBHEADING', 'DOCUMENT_TITLE'].includes(block.type) ? tr('headingLabel') : tr('paragraphLabel')} ${blockNumbers.get(block.id) ?? ''}`.trim();
  const selectedTranslation = selected ? translationByBlock.get(selected) : undefined;
  const parallelRowKeys = useMemo(() => {
    const keys: string[] = [];
    let index = 0;
    while (index < blocks.length) {
      const block = blocks[index]!;
      const frame = frameFor(block);
      if (frame) {
        keys.push(`frame-${frame.frameId}`);
        while (index < blocks.length && frameFor(blocks[index]!)?.frameId === frame.frameId) index += 1;
        continue;
      }
      keys.push(block.id);
      index += 1;
    }
    return keys;
  }, [blocks]);
  const allParallelShown = parallelRowKeys.length > 0 && parallelRowKeys.every((key) => revealedParallel[key]);
  const toggleShowAllParallel = () => {
    setRevealedParallel(allParallelShown ? {} : Object.fromEntries(parallelRowKeys.map((key) => [key, true])));
  };

  const refreshTranslations = async () => {
    const result = await endpoints.blocks(id, language || undefined);
    setTranslations(result.translations);
  };

  const loadSuggestions = async (translationId: string) => {
    try {
      setSuggestions(await endpoints.corrections(translationId));
    } catch {
      setSuggestions([]);
    }
  };

  // A manual suggestion is autosaved. The same persistence path is used by the
  // debounce timer, the explicit button, on blur and when leaving a paragraph.
  const persistCorrection = async (
    translationId: string,
    existing: CorrectionDto | null,
    text: string,
    reason: string,
    locked: boolean,
  ) => {
    const proposedText = text.trim();
    if (!proposedText || !getToken() || locked || existing?.state === 'ACCEPTED') return false;
    setAutosaveState('saving');
    setError('');
    try {
      const body = { proposedText, reason: reason.trim() || undefined };
      const saved = existing
        ? await endpoints.updateCorrection(existing.id, body)
        : await api<CorrectionDto>(`/translations/${translationId}/corrections`, {
          method: 'POST', body: JSON.stringify(body),
        });
      if (draftRef.current.trim() === proposedText) {
        dirtyRef.current = false;
        myCorrectionRef.current = saved;
        setMyCorrection(saved);
        setAutosaveState('saved');
      }
      await loadSuggestions(translationId);
      await refreshTranslations();
      return true;
    } catch (err) {
      setAutosaveState('idle');
      const text = err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : trRef.current('error');
      setError(text);
      notify(text, 'error');
      return false;
    }
  };

  const selectedTranslationId = selectedTranslation?.id;
  const selectedLocked = selectedTranslation?.status === 'APPROVED' || myCorrection?.state === 'ACCEPTED';
  useEffect(() => {
    lockedRef.current = selectedLocked;
  }, [selectedLocked]);

  // Every review form field belongs to the selected paragraph. Clear the old
  // paragraph's values first, then load this user's suggestion plus every
  // suggestion submitted by other users for the newly selected paragraph.
  useEffect(() => {
    draftRef.current = '';
    reasonRef.current = '';
    myCorrectionRef.current = null;
    lockedRef.current = false;
    dirtyRef.current = false;
    setCorrection('');
    setCorrectionReason('');
    setMyCorrection(null);
    setSuggestions([]);
    setAutosaveState('idle');
    setScores({ ...DEFAULT_SCORES });
    setComment('');
    setReport({ severity: 'MAJOR', reason: '' });
    if (!selectedTranslationId || !myUserId) return;
    let active = true;
    setCorrectionLoading(true);
    Promise.all([
      endpoints.myCorrection(selectedTranslationId),
      endpoints.corrections(selectedTranslationId),
    ])
      .then(([record, list]) => {
        if (!active) return;
        myCorrectionRef.current = record;
        lockedRef.current = record?.state === 'ACCEPTED';
        setMyCorrection(record);
        setCorrection(record?.proposedText ?? '');
        setCorrectionReason(record?.reason ?? '');
        draftRef.current = record?.proposedText ?? '';
        reasonRef.current = record?.reason ?? '';
        setSuggestions(list);
      })
      .catch(() => {
        if (!active) return;
        setSuggestions([]);
      })
      .finally(() => { if (active) setCorrectionLoading(false); });
    return () => {
      active = false;
      // Leaving the paragraph is also a save point for an unsaved draft.
      if (dirtyRef.current && !lockedRef.current && draftRef.current.trim()) {
        void persistCorrection(
          selectedTranslationId,
          myCorrectionRef.current,
          draftRef.current,
          reasonRef.current,
          false,
        );
      }
    };
  }, [selectedTranslationId, myUserId]);

  useEffect(() => {
    draftRef.current = correction;
    reasonRef.current = correctionReason;
    if (!selectedTranslationId || !dirtyRef.current || lockedRef.current) return;
    const timer = setTimeout(() => {
      void persistCorrection(
        selectedTranslationId,
        myCorrectionRef.current,
        correction,
        correctionReason,
        lockedRef.current,
      );
    }, 900);
    return () => clearTimeout(timer);
  }, [correction, correctionReason, selectedTranslationId]);

  const changeCorrection = (text: string) => {
    dirtyRef.current = true;
    setAutosaveState('idle');
    setCorrection(text);
  };

  const changeCorrectionReason = (reason: string) => {
    dirtyRef.current = true;
    setAutosaveState('idle');
    setCorrectionReason(reason);
  };

  const correctionStateLabel = (state: CorrectionDto['state']) => (
    state === 'ACCEPTED' ? tr('correctionAcceptedState')
      : state === 'REJECTED' ? tr('correctionRejected')
        : tr('correctionProposed')
  );

  const post = async (path: string, body: unknown, success: string) => {
    setMessage(''); setError('');
    if (!getToken()) {
      const loginMessage = locale === 'ar'
        ? 'سجّل الدخول أولًا لإرسال التقييم أو التصحيح.'
        : locale === 'fr'
          ? 'Connectez-vous d’abord pour évaluer ou proposer une correction.'
          : 'Sign in first to review or suggest a correction.';
      setError(loginMessage);
      notify(loginMessage, 'error');
      return;
    }
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      setMessage(success);
      notify(success, 'success');
      await refreshTranslations();
    } catch (err) {
      const text = err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    }
  };

  const submitCorrection = async () => {
    if (!selectedTranslationId || !correction.trim() || selectedLocked) return;
    setCorrectionLoading(true);
    const saved = await persistCorrection(
      selectedTranslationId,
      myCorrectionRef.current,
      correction,
      correctionReason,
      selectedLocked,
    );
    if (saved) {
      const success = tr('autosaved');
      setMessage(success);
      notify(success, 'success');
    }
    setCorrectionLoading(false);
  };

  const approveSuggestion = async (suggestion: CorrectionDto) => {
    if (!selectedTranslationId || suggestion.state !== 'PROPOSED') return;
    setCorrectionLoading(true);
    setMessage(''); setError('');
    try {
      await endpoints.acceptCorrection(suggestion.id);
      dirtyRef.current = false;
      await loadSuggestions(selectedTranslationId);
      await refreshTranslations();
      const success = tr('suggestionAccepted');
      setMessage(success);
      notify(success, 'success');
    } catch (err) {
      const text = err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    } finally {
      setCorrectionLoading(false);
    }
  };

  const reviewVisual = async (visualId: string, decision: 'ACCEPTED' | 'REJECTED') => {
    setMessage(''); setError('');
    try {
      await endpoints.reviewVisual(id, visualId, { decision });
      await loadVisuals();
      const text = decision === 'ACCEPTED' ? tr('suggestionAccepted') : tr('suggestionRejected');
      setMessage(text);
      notify(text, 'success');
    } catch (err) {
      const text = err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    }
  };

  const renderBlock = (block: BlockDto, source: 'original' | 'translated') => {
    const translation = translationByBlock.get(block.id);
    const metadata = asRecord(block.metadata);
    const originalText = block.text ?? '';
    const text = source === 'original' ? originalText : (translation?.text ?? '—');
    const available = source === 'original' || Boolean(translation?.text);
    const textDir = source === 'translated' ? (language === 'ar' ? 'rtl' : 'ltr') : 'auto';
    const attribution = source === 'translated' && translation?.text ? (
      <div className="mt-2 space-y-1 text-xs text-slate-500">
        <div className="flex items-center gap-1 font-medium text-brand-700">{creditFor(translation)}</div>
        <div className="flex items-center gap-2"><Star size={12} className="text-amber-500" /> {translation.averageScore.toFixed(1)} · {translation.status}</div>
      </div>
    ) : null;
    const wrapper = (children: ReactNode, className = '') => (
      <div
        key={`${block.id}-${source}`}
        onClick={() => setSelected(block.id)}
        className={`cursor-pointer rounded-lg border p-4 transition ${selected === block.id ? 'border-brand-500 bg-brand-50' : 'border-transparent hover:border-slate-200'} ${!available ? 'opacity-40' : ''} ${className}`}
        style={{ fontSize: `${fontSize}px` }}
      >
        {children}
        {attribution}
      </div>
    );

    if (metadata.source === 'docx-textbox') {
      return wrapper(
        <p className="whitespace-pre-wrap leading-7 break-words" dir={textDir} style={{ overflowWrap: 'anywhere' }}>{text}</p>,
        'overflow-auto',
      );
    }

    if (block.type === 'TABLE') {
      const rows = source === 'original' ? tableRows(originalText, metadata) : tableRows(text, {});
      return wrapper(
        <div dir={textDir} className="overflow-x-auto">
          <div className="mb-2 text-xs font-bold uppercase tracking-wide text-brand-600">{tr('tableStructure')}</div>
          <table className="w-full border-collapse border border-slate-300 text-start">
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    rowIndex === 0
                      ? <th key={cellIndex} className="border border-slate-300 bg-slate-50 p-2 text-start align-top font-semibold" dir={textDir}>{cell}</th>
                      : <td key={cellIndex} className="border border-slate-300 p-2 align-top" dir={textDir}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    }

    if (block.type === 'IMAGE') {
      const visualId = typeof metadata.visualElementId === 'string' ? metadata.visualElementId : '';
      const filename = typeof metadata.fileName === 'string' ? metadata.fileName : '';
      const url = visualId ? visualUrls[visualId] : undefined;
      const vector = /\.(emf|wmf)$/i.test(filename);
      const pdf = (typeof metadata.mimeType === 'string' && metadata.mimeType === 'application/pdf') || /\.pdf$/i.test(filename);
      const missing = metadata.missingImage === true;
      return wrapper(
        <figure className="m-0 flex flex-col items-center gap-2">
          {url && !vector ? (
            pdf ? (
              <object
                data={url}
                type="application/pdf"
                className="h-auto w-full max-w-full rounded border border-slate-200"
                style={{ minHeight: '240px' }}
              >
                <a href={url} target="_blank" rel="noreferrer" className="text-xs text-brand-600 underline">
                  {filename || tr('embeddedImage')}
                </a>
              </object>
            ) : (
              <img
                src={url}
                alt={filename || tr('embeddedImage')}
                className="h-auto max-w-full rounded border border-slate-200 object-contain"
                loading="lazy"
                style={{ maxWidth: typeof metadata.widthPt === 'number' ? `${Math.max(120, metadata.widthPt)}pt` : '100%' }}
              />
            )
          ) : (
            <div className="flex min-h-24 w-full items-center justify-center rounded border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
              {missing ? tr('imageNotIncluded') : vector ? tr('vectorImage') : tr('loading')}
            </div>
          )}
          <figcaption className="text-xs text-slate-500">{filename || tr('embeddedImage')}</figcaption>
        </figure>,
      );
    }

    return wrapper(
      <>
        {['CHAPTER', 'HEADING', 'SUBHEADING', 'DOCUMENT_TITLE'].includes(block.type) && (
          <div className="mb-1 text-xs font-bold uppercase tracking-wide text-brand-600">{block.type}</div>
        )}
        <p className="leading-8 whitespace-pre-wrap break-words" dir={textDir} style={{ overflowWrap: 'anywhere' }}>{text}</p>
      </>,
    );
  };

  const renderBlocks = (items: BlockDto[], source: 'original' | 'translated', idSuffix = '') => {
    const rendered: ReactNode[] = [];
    let index = 0;
    while (index < items.length) {
      const block = items[index]!;
      const frame = frameFor(block);
      if (frame) {
        const group: BlockDto[] = [];
        while (index < items.length && frameFor(items[index]!)?.frameId === frame.frameId) {
          group.push(items[index]!);
          index += 1;
        }
        const first = group[0]!;
        rendered.push(
          <div
            key={`frame-${frame.frameId}-${source}`}
            id={`block-${first.id}${idSuffix}`}
            className="my-3 overflow-auto rounded-lg border border-brand-200 bg-brand-50/40 p-3"
            style={frameStyle(frame)}
          >
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-brand-600">{tr('textFrame')}</div>
            {group.map((item) => <div key={item.id}>{renderBlock(item, source)}</div>)}
          </div>,
        );
        continue;
      }
      rendered.push(
        <div id={`block-${block.id}${idSuffix}`} key={`${block.id}-${source}`}>{renderBlock(block, source)}</div>,
      );
      index += 1;
    }
    return rendered;
  };

  // In parallel mode each paragraph's text is hidden by default; the row's
  // "show text" button reveals both the source and translation for that row.
  const renderParallelBlocks = (items: BlockDto[]) => {
    const rows: ReactNode[] = [];
    let index = 0;
    const toggleReveal = (key: string) => setRevealedParallel((current) => {
      const next = { ...current, [key]: !current[key] };
      if (allParallelShown && !next[key]) {
        // Turning one row off from "all shown" keeps others shown.
        const seeded = Object.fromEntries(parallelRowKeys.map((k) => [k, true]));
        return { ...seeded, [key]: false };
      }
      return next;
    });

    const rowBody = (key: string, group: BlockDto[], first: BlockDto) => {
      const revealed = Boolean(revealedParallel[key]) || allParallelShown;
      const originalText = group.map((item) => item.text ?? '').filter(Boolean).join('\n\n');
      const translatedText = group.map((item) => translationByBlock.get(item.id)?.text ?? '').filter(Boolean).join('\n\n');
      const originalDir = 'auto';
      const translatedDir = language === 'ar' ? 'rtl' : 'ltr';
      return (
        <div
          key={`pair-${key}`}
          className={`col-span-2 cursor-pointer border-b border-slate-100 ${selected === first.id ? 'bg-brand-50/40' : ''}`}
          onClick={() => setSelected(first.id)}
        >
          <div className="grid grid-cols-2 divide-x divide-slate-200">
            <div className="p-3 pb-0 text-[10px] font-bold uppercase tracking-wide text-slate-400">{blockLabel(first)}</div>
            <div className="flex items-center justify-between gap-2 p-3 pb-0">
              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{blockLabel(first)}</span>
              <button
                type="button"
                onClick={(event) => { event.stopPropagation(); toggleReveal(key); }}
                aria-expanded={revealed}
                className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50"
              >
                {revealed ? <EyeOff size={13} /> : <Eye size={13} />}
                {revealed ? tr('hideParagraphText') : tr('showParagraphText')}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-slate-200">
            <div id={`block-${first.id}`} className={revealed ? 'p-3 pt-2' : 'px-3 pb-2'}>
              {revealed && <p className="whitespace-pre-wrap text-xs leading-6 text-slate-700" dir={originalDir}>{originalText || '—'}</p>}
            </div>
            <div id={`block-${first.id}-translated`} className={revealed ? 'p-3 pt-2' : 'px-3 pb-2'}>
              {revealed && <p className="whitespace-pre-wrap text-xs leading-6 text-navy-800" dir={translatedDir}>{translatedText || '—'}</p>}
            </div>
          </div>
        </div>
      );
    };

    while (index < items.length) {
      const block = items[index]!;
      const frame = frameFor(block);
      if (frame) {
        const group: BlockDto[] = [];
        while (index < items.length && frameFor(items[index]!)?.frameId === frame.frameId) {
          group.push(items[index]!);
          index += 1;
        }
        const first = group[0]!;
        rows.push(rowBody(`frame-${frame.frameId}`, group, first));
        continue;
      }
      rows.push(rowBody(block.id, [block], block));
      index += 1;
    }
    return rows;
  };

  return (
    <div className={dark ? 'dark bg-navy-950 min-h-screen' : ''}>
      <div className="mx-auto max-w-7xl px-4 py-8">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <Link href={`/${locale}/documents/${id}`} className="btn-secondary text-xs"><ArrowLeft size={14} /> {tr('back')}</Link>
          <select className="input max-w-[180px]" value={language} onChange={(e) => {
            setLanguage(e.target.value);
            setSelected(null);
            setRevealedParallel({});
            if (e.target.value) setMode('parallel');
          }}>
            <option value="">{tr('original')}</option>
            {orderedTranslationLanguages(languages).map((l) => <option key={l.code} value={l.code}>{locale === 'ar' ? l.nameAr : l.nameEn}</option>)}
          </select>
          <div className="flex rounded-lg border border-slate-300 bg-white p-1">
            {(['original', 'translated', 'parallel'] as Mode[]).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${mode === m ? 'bg-navy-800 text-white' : 'text-slate-600'}`}>
                {m === 'parallel' ? <span className="flex items-center gap-1"><Columns2 size={13} /> {tr('parallel')}</span> : tr(m)}
              </button>
            ))}
          </div>
          {isLatexDocument && (
            <button className="btn-secondary flex items-center gap-1 text-xs" onClick={() => setShowLatex(true)} title={tr('latexOpen')}>
              <FileCode2 size={14} /> LaTeX
            </button>
          )}
          {canTranslate && (
            <Link className="btn-secondary flex items-center gap-1 text-xs" href={`/${locale}/documents/${id}/translate${language ? `?language=${encodeURIComponent(language)}` : ''}`}>
              <PenLine size={14} /> {tr('manualTranslation')}
            </Link>
          )}
          <div className="ms-auto flex items-center gap-2">
            <button className="btn-secondary p-2" onClick={() => setFontSize((s) => Math.max(12, s - 1))}><Minus size={14} /></button>
            <button className="btn-secondary p-2" onClick={() => setFontSize((s) => Math.min(28, s + 1))}><Plus size={14} /></button>
            <button className="btn-secondary text-xs" onClick={() => setDark(!dark)}>{dark ? '☀' : '☾'}</button>
          </div>
        </div>

        {message && <p className="mb-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{message}</p>}
        {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {language && translations.length === 0 && (
          <div className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            {tr('noTranslationYet')}{' '}
            <Link className="font-semibold underline" href={`/${locale}/documents/${id}`}>{tr('requestTranslationFromPage')}</Link>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[220px_1fr_300px]">
          <aside
            className="card sticky top-4 z-10 hidden h-fit overflow-y-auto p-4 lg:block"
            style={{ maxHeight: 'calc(100vh - 2rem)' }}
          >
            <h3 className="mb-3 text-xs font-bold uppercase text-slate-500">{locale === 'ar' ? 'المحتويات' : 'Contents'}</h3>
            <div className="space-y-1 text-xs">
              {headings.map((h) => (
                <a key={h.id} href={`#block-${h.id}`} className="block truncate rounded px-2 py-1.5 text-slate-600 hover:bg-slate-100">{h.text}</a>
              ))}
            </div>
            {visuals.length > 0 && (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <h3 className="mb-3 text-xs font-bold uppercase text-slate-500">{tr('visualAnalysis')}</h3>
                <div className="space-y-2">
                  {visuals.map((visual) => {
                    const semantic = visual.coordinates?.semantic;
                    const suggestion = visual.coordinates?.aiSuggestion;
                    const pending = suggestion?.status === 'PENDING_REVIEW';
                    const statusLabel = suggestion?.status === 'ACCEPTED'
                      ? tr('suggestionAccepted')
                      : suggestion?.status === 'REJECTED'
                        ? tr('suggestionRejected')
                        : tr('needsHumanReview');
                    return (
                      <div key={visual.id} className="rounded-lg bg-slate-50 p-2 text-[11px]">
                        <div className="font-semibold text-slate-600">
                          {semantic ? `${tr('localAnalysis')}: ` : ''}{semantic?.summary ?? visual.kind}
                        </div>
                        <div className="mt-0.5 text-slate-400">{visual.kind} · {visual.status}</div>
                        {suggestion && (
                          <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 p-1.5 text-amber-900">
                            <div className="font-semibold">{tr('aiVisualSuggestion')}: {suggestion.summary}</div>
                            <div className="mt-0.5 text-[10px] text-amber-700">
                              {statusLabel} · {suggestion.provider}/{suggestion.model}
                            </div>
                            {suggestion.reviewedBy?.name && (
                              <div className="mt-0.5 text-[10px] text-amber-700">
                                {suggestion.reviewedBy.name}
                              </div>
                            )}
                            {pending && canReviewVisual && (
                              <div className="mt-2 flex gap-1">
                                <button className="btn-primary px-2 py-1 text-[10px]" onClick={() => reviewVisual(visual.id, 'ACCEPTED')}>
                                  {tr('acceptSuggestion')}
                                </button>
                                <button className="btn-secondary px-2 py-1 text-[10px]" onClick={() => reviewVisual(visual.id, 'REJECTED')}>
                                  {tr('rejectSuggestion')}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                        {visual.coordinates?.aiSuggestionWithheld && !canReviewVisual && (
                          <div className="mt-1.5 text-[10px] text-slate-400">{tr('reviewPermissionOnly')}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>

          <div className={`card p-2 ${dark ? 'bg-navy-900' : ''}`}>
            {blocks.length === 0 && <p className="p-8 text-center text-sm text-slate-500">{tr('loading')}</p>}
            {mode === 'parallel' && language && (
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                <p className="text-[11px] leading-5 text-slate-500">{tr('parallelTextHint')}</p>
                {parallelRowKeys.length > 0 && (
                  <button
                    type="button"
                    className="btn-secondary flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                    onClick={toggleShowAllParallel}
                    aria-expanded={allParallelShown}
                  >
                    {allParallelShown ? <EyeOff size={13} /> : <Eye size={13} />}
                    {allParallelShown ? tr('hideAllTexts') : tr('showAllTexts')}
                  </button>
                )}
              </div>
            )}
            {mode === 'parallel' ? (
              <div className="grid grid-cols-2 items-start divide-x divide-slate-200">
                <div className="border-b border-slate-200 px-3 py-2 text-center text-[10px] font-bold uppercase tracking-wide text-brand-600">{tr('sourceText')}</div>
                <div className="border-b border-slate-200 px-3 py-2 text-center text-[10px] font-bold uppercase tracking-wide text-brand-600">{tr('translationText')}</div>
                {renderParallelBlocks(blocks)}
              </div>
            ) : (
              <div className="p-3">{renderBlocks(blocks, mode)}</div>
            )}
          </div>

          <aside
            className="card sticky top-4 z-10 h-fit overflow-y-auto p-5"
            style={{ maxHeight: 'calc(100vh - 2rem)' }}
          >
            <h3 className="mb-4 flex items-center gap-2 text-sm font-bold"><FileText size={16} /> {tr('reviews')}</h3>
            {!selectedTranslation && <p className="text-xs text-slate-500">{locale === 'ar' ? 'اختر فقرة مترجمة للتقييم.' : 'Select a translated paragraph to review it.'}</p>}
            {selectedTranslation && (
              <div className="space-y-4">
                <p className="line-clamp-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">{selectedTranslation.text}</p>
                <p className="text-xs font-medium text-brand-700">{creditFor(selectedTranslation)}</p>
                <div className="space-y-2">
                  {Object.entries(scores).map(([key, value]) => (
                    <label key={key} className="flex items-center justify-between gap-2 text-xs">
                      <span className="capitalize text-slate-600">{key}</span>
                      <input type="range" min={1} max={5} value={value} onChange={(e) => setScores({ ...scores, [key]: Number(e.target.value) })} className="w-24 accent-brand-500" />
                      <span className="w-4 text-end font-bold">{value}</span>
                    </label>
                  ))}
                </div>
                <textarea className="input min-h-[70px] text-xs" placeholder={locale === 'ar' ? 'تعليق (اختياري)' : 'Comment (optional)'} value={comment} onChange={(e) => setComment(e.target.value)} />
                <button className="btn-primary w-full text-xs" onClick={() => post(`/translations/${selectedTranslation.id}/reviews`, { ...scores, comment }, locale === 'ar' ? 'تم حفظ التقييم' : 'Review saved')}>{tr('rate')}</button>
                <div className="border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <label className="label text-xs">{myCorrection ? tr('updateCorrection') : tr('suggestCorrection')}</label>
                    {myCorrection && (
                      <span className={`chip ${myCorrection.state === 'ACCEPTED' ? 'bg-emerald-50 text-emerald-700' : myCorrection.state === 'REJECTED' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                        {tr('correctionState')}: {correctionStateLabel(myCorrection.state)}
                      </span>
                    )}
                  </div>
                  {selectedLocked ? (
                    <p className="mt-2 rounded-lg bg-emerald-50 p-2 text-[11px] leading-5 text-emerald-800">{tr('translationFinal')}</p>
                  ) : (
                    <>
                      <p className="mt-1 text-[10px] leading-4 text-slate-400">{tr('autosaveHint')}</p>
                      {correctionLoading && <p className="mt-1 text-[11px] text-slate-400">{tr('loading')}</p>}
                      <textarea
                        className="input mt-2 min-h-[70px] text-xs"
                        value={correction}
                        disabled={correctionLoading}
                        onChange={(e) => changeCorrection(e.target.value)}
                        onBlur={() => {
                          if (dirtyRef.current && correction.trim() && !selectedLocked) {
                            void persistCorrection(
                              selectedTranslation.id,
                              myCorrectionRef.current,
                              correction,
                              correctionReason,
                              false,
                            );
                          }
                        }}
                      />
                      <input
                        className="input mt-2 text-xs"
                        placeholder={tr('correctionReason')}
                        value={correctionReason}
                        disabled={correctionLoading}
                        onChange={(e) => changeCorrectionReason(e.target.value)}
                        onBlur={() => {
                          if (dirtyRef.current && correction.trim() && !selectedLocked) {
                            void persistCorrection(
                              selectedTranslation.id,
                              myCorrectionRef.current,
                              correction,
                              correctionReason,
                              false,
                            );
                          }
                        }}
                      />
                      <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                        <span className={autosaveState === 'saved' ? 'text-emerald-600' : 'text-slate-400'}>
                          {autosaveState === 'saving' ? tr('autosaving') : autosaveState === 'saved' ? tr('autosaved') : ''}
                        </span>
                        <button
                          className="btn-secondary px-2 py-1 text-[10px]"
                          disabled={!correction.trim() || correctionLoading}
                          onClick={submitCorrection}
                        >
                          {tr('save')}
                        </button>
                      </div>
                    </>
                  )}

                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <h4 className="mb-2 text-xs font-bold text-slate-600">{tr('suggestions')}</h4>
                    {suggestions.length === 0 ? (
                      <p className="text-[11px] text-slate-400">{tr('noSuggestionsYet')}</p>
                    ) : (
                      <div className="space-y-2">
                        {suggestions.map((suggestion) => (
                          <div key={suggestion.id} className="rounded-lg border border-slate-200 bg-white p-2">
                            <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                              <span className="text-[10px] font-semibold text-brand-700">
                                {tr('suggestionBy').replace('{{name}}', suggestion.proposedBy?.displayName ?? '—')}
                              </span>
                              <span className={`text-[9px] ${suggestion.state === 'ACCEPTED' ? 'text-emerald-700' : suggestion.state === 'REJECTED' ? 'text-red-600' : 'text-amber-700'}`}>
                                {correctionStateLabel(suggestion.state)}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap text-[11px] leading-5 text-slate-700" dir="auto">{suggestion.proposedText}</p>
                            {canApproveSuggestion && suggestion.state === 'PROPOSED' && !selectedLocked && (
                              <button
                                className="btn-primary mt-2 px-2 py-1 text-[10px]"
                                disabled={correctionLoading}
                                onClick={() => approveSuggestion(suggestion)}
                              >
                                {tr('approveSuggestion')}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="border-t border-slate-100 pt-4">
                  <label className="label flex items-center gap-1 text-xs"><MessageSquareWarning size={13} /> {tr('reportProblem')}</label>
                  <select className="input text-xs" value={report.severity} onChange={(e) => setReport({ ...report, severity: e.target.value })}>
                    <option>MINOR</option><option>MAJOR</option><option>CRITICAL</option>
                  </select>
                  <input className="input mt-2 text-xs" value={report.reason} onChange={(e) => setReport({ ...report, reason: e.target.value })} />
                  <button className="btn-secondary mt-2 w-full text-xs" disabled={report.reason.length < 5} onClick={() => post(`/translations/${selectedTranslation.id}/reports`, report, locale === 'ar' ? 'تم الإبلاغ' : 'Report submitted')}>{tr('reportProblem')}</button>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
      {showLatex && (
        <LatexWorkspace
          locale={locale}
          documentId={id}
          language={language || 'ar'}
          languages={languages}
          headings={headings}
          onClose={() => setShowLatex(false)}
          onNavigate={(blockId) => document.getElementById(`block-${blockId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
        />
      )}
    </div>
  );
}
