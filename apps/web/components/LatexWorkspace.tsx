'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Download, FileCode2, Loader2, Play, X } from 'lucide-react';
import { ApiError, endpoints, getToken, type BlockDto } from '../lib/api';
import { orderedTranslationLanguages } from '@sanadi/shared';
import { t, type Locale } from '../lib/i18n';

type Tab = 'source' | 'preview';

interface LanguageOption {
  code: string;
  nameEn: string;
  nameAr: string;
}

export function LatexWorkspace({
  locale,
  documentId,
  language,
  languages,
  headings,
  onClose,
  onNavigate,
}: {
  locale: Locale;
  documentId: string;
  language: string;
  languages: LanguageOption[];
  headings: BlockDto[];
  onClose: () => void;
  onNavigate: (blockId: string) => void;
}) {
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);
  const [activeLanguage, setActiveLanguage] = useState(language || languages[0]?.code || 'ar');
  const [source, setSource] = useState('');
  const [loadingSource, setLoadingSource] = useState(true);
  const [tab, setTab] = useState<Tab>('source');
  const [jobId, setJobId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFilename, setPreviewFilename] = useState('latex-preview.pdf');
  const [log, setLog] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoadingSource(true);
    setSource('');
    setError('');
    setNotice('');
    setPreviewUrl(null);

    const load = async () => {
      try {
        const result = await endpoints.latexSource(documentId, activeLanguage);
        if (!active) return;
        if (result.mode === 'READY') {
          setSource(result.source);
          setLoadingSource(false);
          return;
        }
        setNotice(tr('latexSourceQueued'));
        const poll = async () => {
          try {
            const status = await endpoints.downloadStatus(result.jobId);
            if (!active) return;
            if (status.state === 'completed') {
              await load();
            } else if (status.state === 'failed') {
              setError(status.error ?? tr('error'));
              setLoadingSource(false);
            } else {
              timer = setTimeout(poll, 1200);
            }
          } catch (err) {
            if (!active) return;
            setError(err instanceof Error ? err.message : tr('error'));
            setLoadingSource(false);
          }
        };
        timer = setTimeout(poll, 1200);
      } catch (err) {
        if (!active) return;
        setError(err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error'));
        setLoadingSource(false);
      }
    };
    void load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [documentId, activeLanguage]);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const status = await endpoints.latexCompileStatus(jobId);
        if (!active) return;
        if (status.log) setLog(status.log);
        if (status.state === 'completed' && status.fileId) {
          const preview = await endpoints.latexPreviewUrl(status.fileId);
          if (!active) return;
          setPreviewUrl(preview.url);
          setPreviewFilename(preview.filename);
          setTab('preview');
          setNotice(tr('latexReady'));
          setJobId(null);
          return;
        }
        if (status.state === 'failed') {
          setError(status.error ?? tr('error'));
          setJobId(null);
          return;
        }
        timer = setTimeout(poll, 1200);
      } catch (err) {
        if (!active) return;
        setError(err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error'));
        setJobId(null);
      }
    };
    void poll();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [jobId]);

  const compile = async () => {
    setError('');
    setNotice('');
    setLog('');
    if (!getToken()) {
      setError(tr('latexNeedLogin'));
      return;
    }
    if (!source.trim()) return;
    try {
      const result = await endpoints.compileLatex(documentId, { source, languageCode: activeLanguage });
      setJobId(result.jobId);
      setTab('source');
    } catch (err) {
      setError(err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error'));
    }
  };

  const changeLanguage = (code: string) => {
    setActiveLanguage(code);
    setPreviewUrl(null);
    setTab('source');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40" onClick={onClose} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <aside
        className="absolute inset-y-0 end-0 flex w-full max-w-2xl flex-col bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><FileCode2 size={18} /></span>
          <div className="flex-1">
            <h2 className="text-sm font-bold text-navy-900">{tr('latexWorkspace')}</h2>
            <p className="text-xs text-slate-500">{tr('latexSubtitle')}</p>
          </div>
          <select className="input max-w-[150px] text-xs" value={activeLanguage} onChange={(event) => changeLanguage(event.target.value)}>
            {orderedTranslationLanguages(languages).map((item) => (
              <option key={item.code} value={item.code}>{locale === 'ar' ? item.nameAr : item.nameEn}</option>
            ))}
          </select>
          <button className="btn-secondary p-2" onClick={onClose} aria-label={tr('latexClose')}><X size={16} /></button>
        </header>

        <div className="grid flex-1 grid-cols-1 overflow-hidden md:grid-cols-[170px_1fr]" dir="ltr">
          <nav className="hidden overflow-y-auto border-e border-slate-200 bg-slate-50 p-3 md:block">
            <h3 className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">{tr('latexStructure')}</h3>
            <div className="space-y-1">
              {headings.length === 0 && <p className="text-[11px] text-slate-400">—</p>}
              {headings.map((heading) => (
                <button
                  key={heading.id}
                  onClick={() => { onNavigate(heading.id); onClose(); }}
                  className="block w-full truncate rounded px-2 py-1 text-start text-[11px] text-slate-600 hover:bg-white hover:text-brand-700"
                  title={heading.text ?? ''}
                >
                  {heading.text}
                </button>
              ))}
            </div>
          </nav>

          <section className="flex min-h-0 flex-col">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
              <button
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'source' ? 'bg-navy-800 text-white' : 'bg-slate-100 text-slate-600'}`}
                onClick={() => setTab('source')}
              >
                {tr('latexSource')}
              </button>
              <button
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'preview' ? 'bg-navy-800 text-white' : 'bg-slate-100 text-slate-600'}`}
                onClick={() => setTab('preview')}
                disabled={!previewUrl}
              >
                {tr('latexPreview')}
              </button>
              <button className="btn-primary ms-auto text-xs" onClick={() => void compile()} disabled={loadingSource || Boolean(jobId) || !source.trim()}>
                {jobId ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                {jobId ? tr('latexCompiling') : tr('latexCompile')}
              </button>
              {previewUrl && (
                <a className="btn-secondary text-xs" href={previewUrl} download={previewFilename}>
                  <Download size={14} /> {tr('latexDownloadPdf')}
                </a>
              )}
            </div>

            {error && <p className="m-3 flex items-start gap-2 rounded-lg bg-red-50 p-2 text-xs text-red-700"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{error}</p>}
            {notice && <p className="m-3 rounded-lg bg-brand-50 p-2 text-xs text-brand-700">{notice}</p>}

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {tab === 'source' && (
                loadingSource ? (
                  <p className="flex items-center gap-2 p-8 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" />{tr('latexLoading')}</p>
                ) : (
                  <textarea
                    dir="ltr"
                    spellCheck={false}
                    className="input min-h-[420px] w-full resize-y font-mono text-[11px] leading-5"
                    value={source}
                    onChange={(event) => setSource(event.target.value)}
                    aria-label={tr('latexSource')}
                  />
                )
              )}
              {tab === 'preview' && (
                previewUrl ? (
                  <iframe title={tr('latexPreview')} src={previewUrl} className="h-[520px] w-full rounded-lg border border-slate-200 bg-slate-100" />
                ) : (
                  <p className="p-8 text-center text-sm text-slate-500">{tr('latexCompile')}</p>
                )
              )}
              {log && (
                <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <summary className="cursor-pointer text-xs font-semibold text-slate-600">{tr('latexLog')}</summary>
                  <pre dir="ltr" className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-slate-600">{log}</pre>
                </details>
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
