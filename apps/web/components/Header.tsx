'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  Database,
  LayoutDashboard,
  Library,
  LogIn,
  Menu,
  Receipt,
  Shield,
  Upload,
  Wallet,
  X,
  Languages,
} from 'lucide-react';
import { AUTH_TOKEN_EVENT, clearToken, endpoints, getToken } from '../lib/api';
import { type Locale, t } from '../lib/i18n';
import { LanguageSwitcher } from './LanguageSwitcher';

export function Header({ locale }: { locale: Locale }) {
  const pathname = usePathname();
  const [user, setUser] = useState<{ displayName: string; role: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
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

  useEffect(() => {
    setMenuOpen(false);
    setMoreOpen(false);
  }, [pathname]);

  const primaryLinks = [
    { href: `/${locale}`, label: tr('home'), icon: BookOpen },
    { href: `/${locale}/library`, label: tr('library'), icon: Library },
    ...(user ? [
      { href: `/${locale}/dashboard`, label: tr('dashboard'), icon: LayoutDashboard },
      { href: `/${locale}/upload`, label: tr('upload'), icon: Upload },
    ] : []),
  ];

  const secondaryLinks = user ? [
    { href: `/${locale}/manual-translation`, label: tr('manualTranslationQueue'), icon: Languages },
    { href: `/${locale}/memory`, label: tr('memory'), icon: Database },
    { href: `/${locale}/balance`, label: tr('balance'), icon: Wallet },
    { href: `/${locale}/purchases`, label: tr('myPurchases'), icon: Receipt },
    ...(user.role === 'ADMIN' ? [{ href: `/${locale}/admin`, label: tr('admin'), icon: Shield }] : []),
  ] : [];

  const allLinks = [...primaryLinks, ...secondaryLinks];
  const isActive = (href: string) =>
    href === `/${locale}` ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-50 border-b border-gold-500/25 bg-navy-950/95 shadow-[0_10px_30px_-18px_rgba(6,19,36,0.8)] backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5">
        <Link href={`/${locale}`} className="group flex items-center gap-2.5 text-white">
          <span className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-gold-300 to-gold-600 text-navy-950 shadow-book transition duration-300 group-hover:-rotate-3">
            <BookOpen size={21} strokeWidth={2.2} />
            <span className="absolute -bottom-1 -end-1 h-3 w-3 rounded-full border-2 border-navy-950 bg-brand-500" />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-base font-extrabold tracking-tight sm:text-lg">{tr('brand')}</span>
            <span className="mt-1 text-[9px] font-bold uppercase tracking-[0.18em] text-gold-300">
              {tr('digitalLibrary')}
            </span>
          </span>
        </Link>

        <nav className="hidden flex-1 items-center gap-1 lg:flex" aria-label={tr('digitalLibrary')}>
          {primaryLinks.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`nav-link ${isActive(href) ? 'nav-link-active' : ''}`}
              aria-current={isActive(href) ? 'page' : undefined}
            >
              <Icon size={15} /> {label}
            </Link>
          ))}
          {secondaryLinks.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreOpen((open) => !open)}
                aria-expanded={moreOpen}
                className={`nav-link ${moreOpen ? 'nav-link-active' : ''}`}
              >
                {tr('more')}
                <ChevronDown size={14} className={`transition ${moreOpen ? 'rotate-180' : ''}`} />
              </button>
              {moreOpen && (
                <div className="absolute start-0 top-full z-50 mt-2 w-64 rounded-2xl border border-parchment-200 bg-white p-2 text-navy-800 shadow-book">
                  {secondaryLinks.map(({ href, label, icon: Icon }) => (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setMoreOpen(false)}
                      className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition hover:bg-parchment-100 hover:text-navy-950"
                    >
                      <Icon size={16} className="text-gold-600" /> {label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
        </nav>

        <div className="ms-auto flex items-center gap-2">
          <LanguageSwitcher locale={locale} />
          {ready && (user ? (
            <div className="hidden items-center gap-2 sm:flex">
              <span className="max-w-[140px] truncate text-xs font-semibold text-white/80" title={user.displayName}>
                {user.displayName}
              </span>
              <button
                type="button"
                onClick={() => { clearToken(); window.location.reload(); }}
                className="rounded-xl border border-white/20 px-3 py-1.5 text-xs font-bold text-white transition hover:border-gold-300/60 hover:bg-white/10"
              >
                {tr('logout')}
              </button>
            </div>
          ) : (
            <Link href={`/${locale}/login`} className="btn-gold !px-3 !py-1.5 !text-xs">
              <LogIn size={14} /> {tr('login')}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-label={tr('more')}
            className="nav-link lg:hidden"
          >
            {menuOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="border-t border-white/10 bg-navy-950/95 px-4 py-3 lg:hidden">
          <div className="mx-auto grid max-w-7xl gap-1 sm:grid-cols-2">
            {allLinks.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={() => setMenuOpen(false)}
                className={`nav-link ${isActive(href) ? 'nav-link-active' : ''}`}
              >
                <Icon size={16} className="text-gold-300" /> {label}
              </Link>
            ))}
            {ready && user && (
              <button
                type="button"
                onClick={() => { clearToken(); window.location.reload(); }}
                className="nav-link justify-start text-start"
              >
                <LogIn size={16} className="text-gold-300" /> {tr('logout')}
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
