'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, BookOpen, Bookmark, Download, FileText, History, Pencil, Plus, Trash2, Wallet, X } from 'lucide-react';
import { api, clearToken, endpoints, getToken, type AiUsageDto, type DocumentDto } from '../lib/api';
import { formatMoney } from '../lib/format';
import { t, type Locale } from '../lib/i18n';
import { useToast } from './ToastProvider';

export function DashboardView({ locale }: { locale: Locale }) {
  const [docs, setDocs] = useState<DocumentDto[]>([]);
  const [bookmarks, setBookmarks] = useState<unknown[]>([]);
  const [history, setHistory] = useState<unknown[]>([]);
  const [downloads, setDownloads] = useState<unknown[]>([]);
  const [usage, setUsage] = useState<AiUsageDto | null>(null);
  const [creditBalance, setCreditBalance] = useState<{ outstandingUsd: number } | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<DocumentDto | null>(null);
  const [editForm, setEditForm] = useState({ title: '', authorName: '', visibility: 'PRIVATE' });
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);
  const visibilityLabel = (value: string) =>
    value === 'PRIVATE' ? tr('visibilityPrivate')
      : value === 'UNLISTED' ? tr('visibilityUnlisted')
        : value === 'PUBLIC' ? tr('visibilityPublic')
          : value;

  const loadDocuments = () => api<{ items: DocumentDto[] }>('/documents?mine=true&pageSize=50').then((result) => setDocs(result.items));

  useEffect(() => {
    if (!getToken()) { window.location.href = `/${locale}/login`; return; }
    Promise.all([
      loadDocuments(),
      api<unknown[]>('/me/bookmarks'),
      api<unknown[]>('/me/history'),
      api<unknown[]>('/me/downloads'),
    ]).then(([, b, h, dl]) => {
      setBookmarks(b); setHistory(h); setDownloads(dl);
    }).catch((err) => {
      if (err instanceof Error && err.message.includes('401')) { clearToken(); window.location.href = `/${locale}/login`; }
      else setError(err instanceof Error ? err.message : tr('error'));
    });
  }, [locale]);

  useEffect(() => {
    if (!getToken()) return;
    endpoints.aiUsage().then(setUsage).catch(() => undefined);
    endpoints.creditBalance().then(setCreditBalance).catch(() => undefined);
  }, [locale]);

  const stats = [
    { label: tr('myDocuments'), value: docs.length, icon: FileText, tone: 'from-brand-50 to-white text-brand-700' },
    { label: tr('bookmarks'), value: bookmarks.length, icon: Bookmark, tone: 'from-gold-50 to-white text-gold-700' },
    { label: tr('readingHistory'), value: history.length, icon: History, tone: 'from-parchment-100 to-white text-navy-700' },
    { label: tr('downloads'), value: downloads.length, icon: Download, tone: 'from-parchment-100 to-white text-navy-800' },
  ];

  const openEdit = (doc: DocumentDto) => {
    setEditing(doc);
    setEditForm({ title: doc.title, authorName: doc.authorName ?? '', visibility: doc.visibility });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await api(`/documents/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editForm.title,
          authorName: editForm.authorName,
          visibility: editForm.visibility,
        }),
      });
      await loadDocuments();
      notify(tr('documentUpdated'), 'success');
      setEditing(null);
    } catch (err) {
      const text = err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (doc: DocumentDto) => {
    if (!window.confirm(tr('deleteDocumentConfirm').replace('{{title}}', doc.title))) return;
    setBusy(true);
    try {
      await endpoints.deleteDocument(doc.id);
      await loadDocuments();
      notify(tr('documentDeleted'), 'success');
    } catch (err) {
      const text = err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <div className="relative mb-8 overflow-hidden rounded-2xl border border-gold-500/20 bg-navy-950 p-6 text-white shadow-book md:p-8">
        <div className="absolute inset-0 bg-hero-glow opacity-70" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="section-kicker !text-gold-300">{tr('digitalLibrary')}</p>
            <h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">{tr('dashboardTitle')}</h1>
          </div>
          <Link href={`/${locale}/upload`} className="btn-gold !py-2.5 !text-xs">
            <Plus size={16} /> {tr('upload')} <ArrowUpRight size={14} />
          </Link>
        </div>
      </div>
      {error && <p className="mb-5 rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(({ label, value, icon: Icon, tone }) => (
          <div key={label} className={`card flex items-center gap-4 bg-gradient-to-br p-5 ${tone}`}>
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm"><Icon size={21} /></span>
            <div>
              <div className="text-2xl font-extrabold leading-none text-navy-900">{value}</div>
              <div className="mt-1.5 text-xs font-medium text-slate-500">{label}</div>
            </div>
          </div>
        ))}
      </div>
      {usage && (
        <div className="paper-panel mb-8 p-5">
          <h2 className="section-kicker !mb-3">{tr('usageTitle')}</h2>
          <div className="grid gap-3 text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-5">
            <div><span className="font-semibold">{tr('usageCalls')}:</span> {usage.calls}</div>
            <div><span className="font-semibold">{tr('usageFailures')}:</span> {usage.failures} ({Math.round(usage.failureRate * 100)}%)</div>
            <div><span className="font-semibold">{tr('usageTokens')}:</span> {(usage.totalInputTokens + usage.totalOutputTokens).toLocaleString()}</div>
            <div><span className="font-semibold">{tr('usageAvgLatency')}:</span> {usage.avgDurationMs} ms</div>
            <div><span className="font-semibold">{tr('usageCost')}:</span> {usage.pricingKnown ? `$${usage.estimatedCostUsd.toFixed(4)}` : tr('noPriceClaimed')}</div>
          </div>
        </div>
      )}
      {creditBalance && (
        <Link href={`/${locale}/balance`} className="card mb-8 flex flex-wrap items-center justify-between gap-3 border-gold-300/70 bg-gradient-to-l from-gold-50 to-white p-5 transition hover:shadow-book">
          <span className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gold-100 text-gold-700"><Wallet size={20} /></span>
            <span>
              <span className="block text-sm font-bold">{tr('outstandingCredit')}</span>
              <span className="block text-xs text-slate-500">{tr('balanceHelp')}</span>
            </span>
          </span>
          <span className="text-xl font-bold" dir="ltr">{formatMoney(creditBalance.outstandingUsd, locale)}</span>
        </Link>
      )}
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-navy-900 text-gold-300"><BookOpen size={19} /></span>
        <div>
          <p className="section-kicker !mb-0.5">{tr('digitalLibrary')}</p>
          <h2 className="text-xl font-extrabold tracking-tight text-navy-900">{tr('myDocuments')}</h2>
        </div>
      </div>
      {docs.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-parchment-300 bg-white/60 py-14 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gold-50 text-gold-600"><BookOpen size={24} /></span>
          <p className="text-sm text-slate-500">{tr('emptyState')}</p>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="border-b border-parchment-200 bg-parchment-100 text-start text-xs font-bold text-navy-700">
              <tr><th className="p-3 text-start">{tr('title')}</th><th className="p-3 text-start">{tr('status')}</th><th className="p-3 text-start">{tr('visibility')}</th><th className="p-3 text-start">{tr('actions')}</th></tr>
            </thead>
            <tbody>
              {docs.map((doc) => (
                <tr key={doc.id} className="border-b border-parchment-100 transition hover:bg-parchment-50">
                  <td className="p-3 font-semibold text-navy-900">{doc.title}</td>
                  <td className="p-3"><span className="chip !bg-gold-50 !text-gold-700">{doc.status}</span></td>
                  <td className="p-3"><span className="chip">{visibilityLabel(doc.visibility)}</span></td>
                  <td className="p-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <Link className="font-semibold text-brand-600 hover:underline" href={`/${locale}/documents/${doc.id}`}>{tr('details')}</Link>
                      {doc.canManage && (
                        <>
                          <button type="button" className="inline-flex items-center gap-1 font-semibold text-navy-700 hover:underline" onClick={() => openEdit(doc)}>
                            <Pencil size={13} /> {tr('changeDocument')}
                          </button>
                          <button type="button" className="inline-flex items-center gap-1 font-semibold text-red-600 hover:underline disabled:opacity-50" onClick={() => remove(doc)} disabled={busy}>
                            <Trash2 size={13} /> {tr('deleteDocument')}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-book">
            <div className="flex items-center justify-between border-b border-parchment-200 bg-navy-950 px-6 py-4 text-white">
              <h2 className="text-lg font-extrabold">{tr('editDocument')}</h2>
              <button type="button" aria-label={tr('close')} onClick={() => setEditing(null)} className="rounded-lg p-1 transition hover:bg-white/10">
                <X size={18} />
              </button>
            </div>
            <div className="p-6">
              <div className="space-y-4">
                <div><label className="label">{tr('title')}</label><input className="input" value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} /></div>
                <div><label className="label">{tr('author')}</label><input className="input" value={editForm.authorName} onChange={(e) => setEditForm({ ...editForm, authorName: e.target.value })} /></div>
                <div><label className="label">{tr('visibility')}</label>
                  <select className="input" value={editForm.visibility} onChange={(e) => setEditForm({ ...editForm, visibility: e.target.value })}>
                    <option value="PRIVATE">{tr('visibilityPrivate')}</option>
                    <option value="UNLISTED">{tr('visibilityUnlisted')}</option>
                    <option value="PUBLIC">{tr('visibilityPublic')}</option>
                  </select>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button type="button" className="btn-secondary text-xs" onClick={() => setEditing(null)}>{tr('close')}</button>
                <button type="button" className="btn-primary text-xs" disabled={busy || !editForm.title.trim()} onClick={saveEdit}>{busy ? tr('saving') : tr('saveChanges')}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
