'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Bookmark, Download, FileText, History, Pencil, Plus, Trash2, Wallet, X } from 'lucide-react';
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
    { label: tr('myDocuments'), value: docs.length, icon: FileText },
    { label: tr('bookmarks'), value: bookmarks.length, icon: Bookmark },
    { label: tr('readingHistory'), value: history.length, icon: History },
    { label: tr('downloads'), value: downloads.length, icon: Download },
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
      <div className="mb-8 flex items-center justify-between">
        <h1 className="text-3xl font-bold text-navy-900">{tr('dashboardTitle')}</h1>
        <Link href={`/${locale}/upload`} className="btn-primary"><Plus size={16} /> {tr('upload')}</Link>
      </div>
      {error && <p className="mb-5 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(({ label, value, icon: Icon }) => (
          <div key={label} className="card flex items-center gap-4 p-5">
            <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><Icon size={20} /></span>
            <div><div className="text-2xl font-bold">{value}</div><div className="text-xs text-slate-500">{label}</div></div>
          </div>
        ))}
      </div>
      {usage && (
        <div className="card mb-8 p-5">
          <h2 className="mb-3 text-sm font-bold">{tr('usageTitle')}</h2>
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
        <Link href={`/${locale}/balance`} className="card mb-8 flex flex-wrap items-center justify-between gap-3 p-5 transition hover:border-brand-300">
          <span className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><Wallet size={19} /></span>
            <span>
              <span className="block text-sm font-bold">{tr('outstandingCredit')}</span>
              <span className="block text-xs text-slate-500">{tr('balanceHelp')}</span>
            </span>
          </span>
          <span className="text-xl font-bold" dir="ltr">{formatMoney(creditBalance.outstandingUsd, locale)}</span>
        </Link>
      )}
      <h2 className="mb-4 text-xl font-bold">{tr('myDocuments')}</h2>
      {docs.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500">{tr('emptyState')}</div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-start text-xs text-slate-500">
              <tr><th className="p-3 text-start">{tr('title')}</th><th className="p-3 text-start">{tr('status')}</th><th className="p-3 text-start">{tr('visibility')}</th><th className="p-3 text-start">{tr('actions')}</th></tr>
            </thead>
            <tbody>
              {docs.map((doc) => (
                <tr key={doc.id} className="border-t border-slate-100">
                  <td className="p-3 font-semibold">{doc.title}</td>
                  <td className="p-3"><span className="chip">{doc.status}</span></td>
                  <td className="p-3">{doc.visibility}</td>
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
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-bold">{tr('editDocument')}</h2>
              <button type="button" aria-label={tr('close')} onClick={() => setEditing(null)}><X size={18} /></button>
            </div>
            <div className="space-y-4">
              <div><label className="label">{tr('title')}</label><input className="input" value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} /></div>
              <div><label className="label">{tr('author')}</label><input className="input" value={editForm.authorName} onChange={(e) => setEditForm({ ...editForm, authorName: e.target.value })} /></div>
              <div><label className="label">{tr('visibility')}</label>
                <select className="input" value={editForm.visibility} onChange={(e) => setEditForm({ ...editForm, visibility: e.target.value })}>
                  <option value="PRIVATE">PRIVATE</option><option value="UNLISTED">UNLISTED</option><option value="PUBLIC">PUBLIC</option>
                </select>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" className="btn-secondary text-xs" onClick={() => setEditing(null)}>{tr('close')}</button>
              <button type="button" className="btn-primary text-xs" disabled={busy || !editForm.title.trim()} onClick={saveEdit}>{busy ? tr('saving') : tr('saveChanges')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
