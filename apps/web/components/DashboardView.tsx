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
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="section-kicker">{tr('digitalLibrary')}</p>
          <h1 className="text-2xl font-extrabold tracking-tight text-navy-900 md:text-3xl">{tr('dashboardTitle')}</h1>
          <p className="mt-1 text-sm text-slate-500">{tr('myDocuments')}</p>
        </div>
        <Link href={`/${locale}/upload`} className="btn-primary !py-2.5">
          <Plus size={16} /> {tr('upload')} <ArrowUpRight size={14} />
        </Link>
      </div>

      {error && <p className="mb-5 rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="mb-6 grid gap-3 grid-cols-2 xl:grid-cols-4">
        {stats.map(({ label, value, icon: Icon }) => (
          <div key={label} className="card px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-slate-500">{label}</p>
                <p className="mt-1 text-2xl font-extrabold tracking-tight text-navy-900">{value}</p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-parchment-100 text-navy-800 ring-1 ring-parchment-200">
                <Icon size={17} />
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="mb-6 grid gap-3 lg:grid-cols-3">
        <div className="card p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-navy-900">{tr('usageTitle')}</h2>
            <p className="text-[11px] text-slate-500">AI</p>
          </div>
          {usage ? (
            <div className="grid gap-2 grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
              <div className="rounded-lg bg-parchment-50 px-3 py-2 ring-1 ring-parchment-200"><div className="text-[11px] font-medium text-slate-500">{tr('usageCalls')}</div><div className="mt-0.5 text-base font-bold text-navy-900">{usage.calls}</div></div>
              <div className="rounded-lg bg-parchment-50 px-3 py-2 ring-1 ring-parchment-200"><div className="text-[11px] font-medium text-slate-500">{tr('usageFailures')}</div><div className="mt-0.5 text-base font-bold text-navy-900">{usage.failures} <span className="text-[11px] font-medium text-slate-500">({Math.round(usage.failureRate * 100)}%)</span></div></div>
              <div className="rounded-lg bg-parchment-50 px-3 py-2 ring-1 ring-parchment-200"><div className="text-[11px] font-medium text-slate-500">{tr('usageTokens')}</div><div className="mt-0.5 text-base font-bold text-navy-900">{(usage.totalInputTokens + usage.totalOutputTokens).toLocaleString()}</div></div>
              <div className="rounded-lg bg-parchment-50 px-3 py-2 ring-1 ring-parchment-200"><div className="text-[11px] font-medium text-slate-500">{tr('usageAvgLatency')}</div><div className="mt-0.5 text-base font-bold text-navy-900">{usage.avgDurationMs} <span className="text-[11px] font-medium text-slate-500">ms</span></div></div>
              <div className="rounded-lg bg-parchment-50 px-3 py-2 ring-1 ring-parchment-200"><div className="text-[11px] font-medium text-slate-500">{tr('usageCost')}</div><div className="mt-0.5 text-base font-bold text-navy-900">{usage.pricingKnown ? `$${usage.estimatedCostUsd.toFixed(4)}` : tr('noPriceClaimed')}</div></div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-parchment-300 bg-parchment-50/60 p-4 text-sm text-slate-500">{tr('loading')}</div>
          )}
        </div>

        <Link href={`/${locale}/balance`} className="card flex flex-col justify-between p-4 transition hover:border-gold-300 hover:shadow-book">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">{tr('outstandingCredit')}</p>
              <p className="mt-1 text-2xl font-extrabold tracking-tight text-navy-900" dir="ltr">{formatMoney(creditBalance?.outstandingUsd ?? 0, locale)}</p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold-50 text-gold-700 ring-1 ring-gold-200">
              <Wallet size={17} />
            </span>
          </div>
          <p className="mt-3 text-[11px] leading-5 text-slate-500">{tr('balanceHelp')}</p>
        </Link>
      </div>

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-parchment-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-navy-900 text-gold-300"><BookOpen size={17} /></span>
            <div>
              <h2 className="text-base font-bold text-navy-900">{tr('myDocuments')}</h2>
              <p className="text-xs text-slate-500">{docs.length} {tr('documents')}</p>
            </div>
          </div>
          <Link href={`/${locale}/upload`} className="btn-secondary !py-2 !text-xs"><Plus size={14} /> {tr('upload')}</Link>
        </div>
        {docs.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gold-50 text-gold-600"><BookOpen size={24} /></span>
            <p className="text-sm text-slate-500">{tr('emptyState')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-parchment-50 text-start text-xs font-semibold uppercase tracking-[0.04em] text-slate-500">
                <tr>
                  <th className="px-5 py-3 text-start">{tr('title')}</th>
                  <th className="px-5 py-3 text-start">{tr('status')}</th>
                  <th className="px-5 py-3 text-start">{tr('visibility')}</th>
                  <th className="px-5 py-3 text-start">{tr('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((doc) => (
                  <tr key={doc.id} className="border-t border-parchment-100 transition hover:bg-parchment-50/70">
                    <td className="px-5 py-3.5 font-semibold text-navy-900">{doc.title}</td>
                    <td className="px-5 py-3.5"><span className="chip !bg-gold-50 !text-gold-700">{doc.status}</span></td>
                    <td className="px-5 py-3.5"><span className="chip">{visibilityLabel(doc.visibility)}</span></td>
                    <td className="px-5 py-3.5">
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
      </div>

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
