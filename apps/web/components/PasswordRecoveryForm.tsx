'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { useToast } from './ToastProvider';

type Mode = 'forgot' | 'reset';

/** Password recovery: real SMTP delivery when configured, otherwise a clearly labeled local link. */
export function PasswordRecoveryForm({ locale, mode }: { locale: Locale; mode: Mode }) {
  const router = useRouter();
  const params = useSearchParams();
  const notify = useToast();
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [localLink, setLocalLink] = useState('');
  const [busy, setBusy] = useState(false);
  const token = params.get('token') ?? '';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(''); setNotice(''); setLocalLink('');
    if (mode === 'reset' && password !== confirm) {
      setError(tr('passwordMismatch'));
      notify(tr('passwordMismatch'), 'error');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'forgot') {
        const result = await api<{ message: string; devResetUrl?: string }>('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(result.message);
        notify(result.message, 'success');
        if (result.devResetUrl) setLocalLink(result.devResetUrl);
      } else {
        const result = await api<{ message: string }>('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token, password }),
        });
        setNotice(result.message);
        notify(result.message, 'success');
        window.setTimeout(() => router.push(`/${locale}/login`), 1500);
      }
    } catch (err) {
      const text = err instanceof ApiError ? `${err.status}: ${err.message}` : err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card p-8">
        <h1 className="mb-2 text-2xl font-bold text-navy-900">{tr(mode === 'forgot' ? 'forgotPasswordTitle' : 'resetPasswordTitle')}</h1>
        {mode === 'forgot' && <p className="mb-6 text-sm text-slate-500">{tr('forgotPasswordHelp')}</p>}
        {mode === 'reset' && !token && <p className="mb-6 rounded-lg bg-red-50 p-3 text-sm text-red-700">{tr('error')}: token</p>}
        <form onSubmit={submit} className="space-y-4">
          {mode === 'forgot' ? (
            <div>
              <label className="label">Email</label>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          ) : (
            <>
              <div>
                <label className="label">{tr('newPassword')}</label>
                <input className="input" type="password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div>
                <label className="label">{tr('confirmPassword')}</label>
                <input className="input" type="password" required minLength={10} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </div>
            </>
          )}
          {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
          {localLink && (
            <div className="rounded-lg bg-amber-50 p-3 text-xs">
              <p className="mb-2 font-semibold text-amber-900">{tr('localResetLink')}</p>
              <a className="break-all font-semibold text-brand-700 underline" href={localLink}>{localLink}</a>
            </div>
          )}
          <button className="btn-primary w-full" disabled={busy || (mode === 'reset' && !token)}>
            {busy ? tr('loading') : tr(mode === 'forgot' ? 'sendResetLink' : 'resetPassword')}
          </button>
        </form>
        <p className="mt-5 text-center text-sm text-slate-500">
          <Link className="font-semibold text-brand-600" href={`/${locale}/login`}>{tr('login')}</Link>
        </p>
      </div>
    </div>
  );
}
