import type {
  OnBeforeRequestListenerDetails,
  OnHeadersReceivedListenerDetails,
  Session,
  WebContents,
} from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { HttpsFirst, secureAnswerTimeout } from '../electron/https-first.ts';

const session = {} as Session;
const page = (): WebContents => ({ session }) as unknown as WebContents;

function request(contents: WebContents, id: number, url: string): OnBeforeRequestListenerDetails {
  return {
    id,
    url,
    resourceType: 'mainFrame',
    webContents: contents,
  } as unknown as OnBeforeRequestListenerDetails;
}

function response(
  contents: WebContents,
  id: number,
  statusCode: number,
): OnHeadersReceivedListenerDetails {
  return {
    id,
    statusCode,
    resourceType: 'mainFrame',
    webContents: contents,
  } as unknown as OnHeadersReceivedListenerDetails;
}

describe('HttpsFirst', () => {
  it('sends a page to the secure address and offers the insecure one when that fails', async () => {
    const https = new HttpsFirst({ enabled: () => true, allowlist: () => [] });
    const contents = page();
    expect(await https.beforeRequest(request(contents, 1, 'http://example.org/a'))).toEqual({
      redirectURL: 'https://example.org/a',
    });
    // The redirected request keeps its id and is not changed again.
    expect(
      await https.beforeRequest(request(contents, 1, 'https://example.org/a')),
    ).toBeUndefined();
    expect(https.insecureAddressFor(contents, 'https://other.example/')).toBeUndefined();
    expect(https.insecureAddressFor(contents, 'https://example.org/a')).toBe(
      'http://example.org/a',
    );
    expect(https.insecureAddressFor(contents, 'https://example.org/a')).toBeUndefined();
  });

  it('stops a secure address that sends the page back to the insecure one', async () => {
    const https = new HttpsFirst({ enabled: () => true, allowlist: () => [] });
    const contents = page();
    await https.beforeRequest(request(contents, 7, 'http://example.org/'));
    https.headersReceived(response(contents, 7, 301));
    expect(await https.beforeRequest(request(contents, 7, 'http://example.org/'))).toEqual({
      cancel: true,
    });
    expect(https.insecureAddressFor(contents, 'http://example.org/')).toBe('http://example.org/');
  });

  it('forgets a navigation that loaded securely or that another one replaced', async () => {
    const https = new HttpsFirst({ enabled: () => true, allowlist: () => [] });
    const contents = page();
    await https.beforeRequest(request(contents, 1, 'http://example.org/'));
    https.headersReceived(response(contents, 1, 200));
    expect(https.insecureAddressFor(contents, 'https://example.org/')).toBeUndefined();
    await https.beforeRequest(request(contents, 2, 'http://example.org/'));
    await https.beforeRequest(request(contents, 3, 'https://other.example/'));
    expect(https.insecureAddressFor(contents, 'https://example.org/')).toBeUndefined();
    // A new navigation to the insecure address of the same site is upgraded again.
    expect(await https.beforeRequest(request(contents, 4, 'http://example.org/'))).toEqual({
      redirectURL: 'https://example.org/',
    });
  });

  it('leaves sites alone when it is off, after continuing, and for other requests', async () => {
    let enabled = false;
    // Hosts under public suffixes, which HTTPS-First would upgrade without the exceptions.
    const https = new HttpsFirst({
      enabled: () => enabled,
      allowlist: () => ['intranet.example.com'],
    });
    const contents = page();
    expect(await https.beforeRequest(request(contents, 1, 'http://example.org/'))).toBeUndefined();
    enabled = true;
    expect(
      await https.beforeRequest(request(contents, 2, 'http://intranet.example.com/')),
    ).toBeUndefined();
    https.allow(contents, 'http://example.org/page');
    expect(await https.beforeRequest(request(contents, 3, 'http://example.org/'))).toBeUndefined();
    // Another session, such as that of a private window, has its own exceptions.
    const other = { session: {} as Session } as unknown as WebContents;
    expect(await https.beforeRequest(request(other, 4, 'http://example.org/'))).toEqual({
      redirectURL: 'https://example.org/',
    });
    const image = {
      ...request(contents, 5, 'http://cdn.example.com/a.png'),
      resourceType: 'image',
    };
    expect(await https.beforeRequest(image as OnBeforeRequestListenerDetails)).toBeUndefined();
  });

  it('tells which hosts people opened insecurely and sends them to the secure address again', async () => {
    let enabled = true;
    const https = new HttpsFirst({
      enabled: () => enabled,
      allowlist: () => ['intranet.example.com'],
    });
    const contents = page();
    const privatePage = { session: {} as Session } as unknown as WebContents;
    https.allow(contents, 'http://Example.org/page');
    https.allow(contents, 'http://other.example/');
    https.allow(privatePage, 'http://example.org/');
    expect(https.isAllowed(contents, 'example.org')).toBe(true);
    // A host of the allowlist was never opened past the warning.
    expect(https.isAllowed(contents, 'intranet.example.com')).toBe(false);
    // While HTTPS-First is off, no host is opened past its warning.
    enabled = false;
    expect(https.isAllowed(contents, 'example.org')).toBe(false);
    enabled = true;
    expect(https.revoke(contents, 'EXAMPLE.org')).toBe(true);
    expect(https.revoke(contents, 'example.org')).toBe(false);
    expect(https.isAllowed(contents, 'example.org')).toBe(false);
    expect(await https.beforeRequest(request(contents, 1, 'http://example.org/'))).toEqual({
      redirectURL: 'https://example.org/',
    });
    // Only that host, and only in that session.
    expect(https.isAllowed(contents, 'other.example')).toBe(true);
    expect(https.isAllowed(privatePage, 'example.org')).toBe(true);
  });

  it('leaves names under no public suffix, such as those of routers, insecure', async () => {
    const https = new HttpsFirst({ enabled: () => true, allowlist: () => [] });
    const contents = page();
    for (const url of ['http://fritz.box/', 'http://speedport.ip/', 'http://printer.corp/']) {
      expect(await https.beforeRequest(request(contents, 1, url))).toBeUndefined();
    }
    expect(await https.beforeRequest(request(contents, 2, 'http://example.co.uk/'))).toEqual({
      redirectURL: 'https://example.co.uk/',
    });
  });

  it('shows the warning when the secure address gives no answer in time', async () => {
    const https = new HttpsFirst({ enabled: () => true, allowlist: () => [] });
    const stop = vi.fn();
    const contents = { session, stop, isDestroyed: () => false } as unknown as WebContents;
    // The list of public suffixes loads before the clock stands still.
    await https.beforeRequest(request(contents, 1, 'http://example.org/a'));
    vi.useFakeTimers();
    try {
      // A load that someone stopped before the time is up shows no warning.
      expect(https.insecureAddressFor(contents, 'https://example.org/a', true)).toBeUndefined();
      await https.beforeRequest(request(contents, 2, 'http://example.org/a'));
      vi.advanceTimersByTime(secureAnswerTimeout);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(https.insecureAddressFor(contents, 'https://example.org/a', true)).toBe(
        'http://example.org/a',
      );
      // An answer in time lets the load go on.
      await https.beforeRequest(request(contents, 3, 'http://example.org/b'));
      https.headersReceived(response(contents, 3, 200));
      vi.advanceTimersByTime(secureAnswerTimeout);
      expect(stop).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a page that a service worker answered load, and times every redirect', async () => {
    const https = new HttpsFirst({ enabled: () => true, allowlist: () => [] });
    const stop = vi.fn();
    const contents = { session, stop, isDestroyed: () => false } as unknown as WebContents;
    await https.beforeRequest(request(contents, 1, 'http://example.org/'));
    vi.useFakeTimers();
    try {
      // The service worker of the site answers: the page shows without a response that the
      // request pipeline sees.
      https.committed(contents);
      vi.advanceTimersByTime(secureAnswerTimeout);
      expect(stop).not.toHaveBeenCalled();
      expect(https.insecureAddressFor(contents, 'https://example.org/', true)).toBeUndefined();
      // A redirect to another host that then gives no answer in time shows the warning.
      await https.beforeRequest(request(contents, 2, 'http://example.org/'));
      vi.advanceTimersByTime(secureAnswerTimeout - 1);
      https.headersReceived(response(contents, 2, 301));
      vi.advanceTimersByTime(secureAnswerTimeout - 1);
      expect(stop).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(https.insecureAddressFor(contents, 'https://www.example.org/', true)).toBe(
        'http://example.org/',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets the insecure addresses of a session that ended', () => {
    const https = new HttpsFirst({ enabled: () => true, allowlist: () => [] });
    const privatePage = { session: {} as Session } as unknown as WebContents;
    const contents = page();
    https.allow(privatePage, 'http://example.org/');
    https.allow(contents, 'http://example.org/');
    https.forgetSession(privatePage.session);
    expect(https.isAllowed(privatePage, 'example.org')).toBe(false);
    expect(https.isAllowed(contents, 'example.org')).toBe(true);
  });
});
