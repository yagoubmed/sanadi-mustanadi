'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, api, setToken } from '../lib/api';
import { t, type Locale } from '../lib/i18n';
import { useToast } from './ToastProvider';

export function AuthForm({ locale, mode }: { locale: Locale; mode: 'login' | 'register' }) {
  const router = useRouter();
  const notify = useToast();
  const [form, setForm] = useState({ email: '', password: '', displayName: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await api<{ token: string }>(`/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify(mode === 'register'
          ? { email: form.email, password: form.password, displayName: form.displayName, interfaceLang: locale }
          : { email: form.email, password: form.password }),
      });
      setToken(result.token);
      router.push(`/${locale}/dashboard`);
      router.refresh();
    } catch (err) {
      const text = err instanceof ApiError && err.status === 0
        ? locale === 'ar'
          ? 'تعذر الاتصال بالخادم. تأكد من تشغيل API ثم أعد المحاولة.'
          : 'Cannot reach the server. Make sure the API is running, then try again.'
        : err instanceof Error ? err.message : tr('error');
      setError(text);
      notify(text, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card p-8">
        <h1 className="mb-6 text-2xl font-bold text-navy-900">{mode === 'login' ? tr('login') : tr('register')}</h1>
        <form onSubmit={submit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label className="label">{locale === 'ar' ? 'الاسم' : 'Display name'}</label>
              <input className="input" required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            </div>
          )}
          <div>
            <label className="label">Email</label>
            <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label className="label">{locale === 'ar' ? 'كلمة المرور' : 'Password'}</label>
            <input className="input" type="password" required minLength={mode === 'register' ? 10 : 1} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
          {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? tr('loading') : mode === 'login' ? tr('login') : tr('register')}</button>
          {mode === 'login' && (
            <div className="text-center">
              <Link className="text-xs font-semibold text-brand-600 hover:underline" href={`/${locale}/forgot-password`}>{tr('forgotPassword')}</Link>
            </div>
          )}
        </form>
        <p className="mt-5 text-center text-sm text-slate-500">
          {mode === 'login' ? (
            <>{locale === 'ar' ? 'ليس لديك حساب؟' : 'No account?'} <Link className="font-semibold text-brand-600" href={`/${locale}/register`}>{tr('register')}</Link></>
          ) : (
            <>{locale === 'ar' ? 'لديك حساب بالفعل؟' : 'Already registered?'} <Link className="font-semibold text-brand-600" href={`/${locale}/login`}>{tr('login')}</Link></>
          )}
        </p>
        {mode === 'login' && (
          <div className="mt-6 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
            Demo: user@sanadi.local / User12345! &nbsp;·&nbsp; reviewer@sanadi.local / Reviewer12345! &nbsp;·&nbsp; admin@sanadi.local / Admin12345!
          </div>
        )}
      </div>
    </div>
  );
}
