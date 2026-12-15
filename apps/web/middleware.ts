import { NextRequest, NextResponse } from 'next/server';
import { isLocale } from './lib/i18n';

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const segments = pathname.split('/').filter(Boolean);
  const locale = segments[0];

  if (locale && isLocale(locale)) {
    const headers = new Headers(request.headers);
    headers.set('x-sanadi-locale', locale);
    return NextResponse.next({ request: { headers } });
  }

  if (pathname === '/') {
    return NextResponse.redirect(new URL('/ar', request.url));
  }

  return NextResponse.redirect(new URL(`/ar${pathname}`, request.url));
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api).*)'],
};
