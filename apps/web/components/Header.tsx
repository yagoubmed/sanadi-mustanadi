'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BookOpen, LayoutDashboard, Library, LogIn, Upload, Database, Shield, Wallet, Languages, Receipt } from 'lucide-react';
import { AUTH_TOKEN_EVENT, clearToken, endpoints, getToken } from '../lib/api';
import { type Locale, t } from '../lib/i18n';
import { LanguageSwitcher } from './LanguageSwitcher';

export function Header({ locale }: { locale: Locale }) {
  const [user, setUser] = useState<{ displayName: string; role: string } | null>(null);
  const [ready, setReady] = useState(false);
  const tr = (key: Parameters<typeof t>[1]) => t(locale, key);

  useEffect(() => {
    let active = true;
    const loadUser = async () => {
      if (!getToken()) {
        if (active) { setUser(null); setReady(true); }
        return;
      }
      try {
        const me = await endpoints.me();
        if (active) setUser({ displayName: me.displayName, role: me.role });
      } catch {
        clearToken();
        if (active) setUser(null);
      } finally {
        if (active) setReady(true);
      }
    };
    void loadUser();
    // Login/logout happen client-side, so the header must react without a full reload.
    window.addEventListener(AUTH_TOKEN_EVENT, loadUser);
    return () => {
      active = false;
      window.removeEventListener(AUTH_TOKEN_EVENT, loadUser);
    };
  }, []);

  const links = [
    { href: `/${locale}`, label: tr('home'), icon: BookOpen },
    { href: `/${locale}/library`, label: tr('library'), icon: Library },
    ...(user ? [
      { href: `/${locale}/dashboard`, label: tr('dashboard'), icon: LayoutDashboard },
      { href: `/${locale}/manual-translation`, label: tr('manualTranslationQueue'), icon: Languages },
      { href: `/${locale}/upload`, label: tr('upload'), icon: Upload },
      { href: `/${locale}/memory`, label: tr('memory'), icon: Database },
      { href: `/${locale}/balance`, label: tr('balance'), icon: Wallet },
      { href: `/${locale}/purchases`, label: tr('myPurchases'), icon: Receipt },
    ] : []),
    ...(user?.role === 'ADMIN' ? [{ href: `/${locale}/admin`, label: tr('admin'), icon: Shield }] : []),
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-navy-950/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
        <Link href={`/${locale}`} className="flex items-center gap-2 text-white">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500"><BookOpen size={20} /></span>
          <span className="text-lg font-bold">{tr('brand')}</span>
        </Link>
        <nav className="hidden flex-1 items-center gap-1 md:flex">
          {links.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-white/75 transition hover:bg-white/10 hover:text-white">
              <Icon size={15} /> {label}
            </Link>
          ))}
        </nav>
        <div className="ms-auto flex items-center gap-3">
          <LanguageSwitcher locale={locale} />
          {ready && (user ? (
            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-white/70 sm:inline">{user.displayName}</span>
              <button
                type="button"
                onClick={() => { clearToken(); window.location.reload(); }}
                className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
              >
                {tr('logout')}
              </button>
            </div>
          ) : (
            <Link href={`/${locale}/login`} className="flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-600">
              <LogIn size={14} /> {tr('login')}
            </Link>
          ))}
        </div>
      </div>
    </header>
  );
}
