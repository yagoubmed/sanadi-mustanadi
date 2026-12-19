import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('API base selection', () => {
  const originalServerUrl = process.env.API_SERVER_URL;
  const originalPublicUrl = process.env.NEXT_PUBLIC_API_URL;

  beforeEach(() => {
    vi.resetModules();
    process.env.API_SERVER_URL = 'http://api:4000/api';
    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:4000/api';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalServerUrl === undefined) delete process.env.API_SERVER_URL;
    else process.env.API_SERVER_URL = originalServerUrl;
    if (originalPublicUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = originalPublicUrl;
  });

  it('uses the internal API URL from server components', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '[]' });
    vi.stubGlobal('fetch', fetchMock);
    const { endpoints } = await import('./api');

    await endpoints.languages();

    expect(fetchMock).toHaveBeenCalledWith(
      'http://api:4000/api/languages',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('calls the credit balance, ledger and rate endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '[]' });
    vi.stubGlobal('fetch', fetchMock);
    const { endpoints } = await import('./api');

    await endpoints.creditBalance();
    await endpoints.creditEntries('page=2&pageSize=20&status=OUTSTANDING');
    await endpoints.creditRates();

    const urls = fetchMock.mock.calls.map((call) => call[0]);
    expect(urls).toContain('http://api:4000/api/me/credits');
    expect(urls).toContain('http://api:4000/api/me/credits/entries?page=2&pageSize=20&status=OUTSTANDING');
    expect(urls).toContain('http://api:4000/api/me/credits/rates');
  });

  it('calls the manual-translation request queue endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '[]' });
    vi.stubGlobal('fetch', fetchMock);
    const { endpoints } = await import('./api');

    await endpoints.manualTranslationRequests();
    await endpoints.requestManualTranslation('doc1', { targetLanguageCode: 'ar' });

    const urls = fetchMock.mock.calls.map((call) => call[0]);
    expect(urls).toContain('http://api:4000/api/manual-translation-requests');
    expect(urls).toContain('http://api:4000/api/documents/doc1/manual-translation/request');
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ targetLanguageCode: 'ar' }),
    }));
  });

  it('surfaces nested backend validation messages', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({
        statusCode: 400,
        error: { message: 'Invalid upload metadata: publicationYear: Number must be greater than or equal to 1' },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { ApiError, api } = await import('./api');

    await expect(api('/documents/upload', { method: 'POST' })).rejects.toMatchObject({
      status: 400,
      message: 'Invalid upload metadata: publicationYear: Number must be greater than or equal to 1',
    });
    await expect(api('/documents/upload', { method: 'POST' })).rejects.toBeInstanceOf(ApiError);
  });

  it('reports network failures with status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const { ApiError, api } = await import('./api');

    await expect(api('/auth/login')).rejects.toMatchObject({ status: 0 });
    await expect(api('/auth/login')).rejects.toBeInstanceOf(ApiError);
  });

  it('does not send an expired session token to public login and 2FA challenge endpoints', async () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: vi.fn().mockReturnValue('expired-session') },
    });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '{}' });
    vi.stubGlobal('fetch', fetchMock);
    const { api } = await import('./api');

    await api('/auth/login', { method: 'POST', body: '{}' });
    await api('/auth/login/2fa', { method: 'POST', body: '{}' });

    expect(fetchMock.mock.calls[0]?.[1].headers).not.toHaveProperty('Authorization');
    expect(fetchMock.mock.calls[1]?.[1].headers).not.toHaveProperty('Authorization');
  });

  it('keeps sending session tokens to protected API endpoints', async () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: vi.fn().mockReturnValue('active-session') },
    });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '{}' });
    vi.stubGlobal('fetch', fetchMock);
    const { api } = await import('./api');

    await api('/documents/doc1');

    expect(fetchMock.mock.calls[0]?.[1].headers).toHaveProperty('Authorization', 'Bearer active-session');
  });
});
