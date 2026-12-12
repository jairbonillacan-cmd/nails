const SW_VERSION = new URL(self.location.href).searchParams.get('v') || 'v2';
const PAGE_CACHE = `laikona-pages-${SW_VERSION}`;
const STATIC_CACHE = `laikona-static-${SW_VERSION}`;
const ALLOWED_CACHES = [PAGE_CACHE, STATIC_CACHE];

const PRECACHE_ASSETS = [
  '/manifest.webmanifest',
  '/brand/laikona-avatar.svg',
  '/brand/laikona-app-192.png',
  '/landing/logo-negro.svg',
  '/landing/logo-blanco.svg',
];

const CACHEABLE_NAV_PREFIXES = [
  '/links',
  '/aviso-de-privacidad',
];

const IMMUTABLE_STATIC_PREFIX = '/_next/static/';

const STATIC_ASSET_PREFIXES = [
  '/landing/',
  '/brand/',
  '/gallery/',
  '/_next/static/',
];

const STATIC_EXACT_PATHS = new Set([
  '/manifest.webmanifest',
  '/favicon.ico',
]);

function isNeverCachePath(pathname) {
  return (
    pathname === '/sw.js' ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/mis-citas' ||
    pathname.startsWith('/mis-citas/') ||
    pathname.startsWith('/cita/') ||
    pathname === '/reservar' ||
    pathname.startsWith('/reservar/') ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next/static/development/') ||
    pathname.startsWith('/_next/webpack-hmr') ||
    pathname.startsWith('/_next/static/hmr-client')
  );
}

function buildOfflineHtmlResponse(pathname) {
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');
  const heading = isAdmin ? 'Panel sin conexión' : 'Sin conexión';
  const copy = isAdmin
    ? 'No pudimos conectar con el panel de LAIKONA NAILS. Verifica tu internet e intenta de nuevo.'
    : 'No pudimos abrir esta vista sin internet. Tus citas siguen a salvo; intenta de nuevo al reconectarte.';
  return new Response(
    `<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading} · LAIKONA NAILS</title></head><body style="margin:0;min-height:100dvh;display:grid;place-items:center;padding:1.5rem;font-family:system-ui,-apple-system,sans-serif;background:#faf9f7;color:#111111"><main style="max-width:28rem;width:100%;background:#ffffff;border:1px solid #e6e3de;border-radius:1.25rem;overflow:hidden;text-align:center;box-shadow:0 20px 40px -28px rgba(17,17,17,.22)"><header style="background:#111111;color:#ffffff;padding:1.75rem 1.5rem;border-bottom:3px solid #a61b34"><strong style="letter-spacing:.14em;font-size:.75rem;text-transform:uppercase;opacity:.88">LAIKONA NAILS</strong><h1 style="margin:.5rem 0 0;font-family:Georgia,serif;font-size:1.75rem;font-weight:500">${heading}</h1></header><section style="padding:1.5rem"><p style="margin:0 0 1.25rem;color:#4a4845;line-height:1.55">${copy}</p><a href="" style="display:inline-block;padding:.75rem 1.5rem;border-radius:999px;background:#111111;color:#ffffff;font-weight:600;text-decoration:none">Reintentar</a></section></main></body></html>`,
    {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

async function networkOnlyNavigationWithOfflineFallback(request, pathname) {
  try {
    return await fetch(request);
  } catch {
    return buildOfflineHtmlResponse(pathname);
  }
}

function isCacheableNavigation(pathname) {
  return CACHEABLE_NAV_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix),
  );
}

function isStaticAsset(pathname) {
  if (STATIC_EXACT_PATHS.has(pathname)) return true;
  return STATIC_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_ASSETS.map((url) =>
            fetch(url)
              .then((res) => {
                if (res && res.ok) {
                  return cache.put(url, res);
                }
                return undefined;
              })
              .catch(() => undefined),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !ALLOWED_CACHES.includes(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheControlPrivateOrNoStore(response) {
  const cc = (response.headers.get('cache-control') || '').toLowerCase();
  return cc.includes('no-store') || cc.includes('private');
}

async function networkFirstNavigation(request, pathname) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const networkResponse = await fetch(request);
    if (
      networkResponse &&
      networkResponse.ok &&
      networkResponse.type === 'basic' &&
      !isCacheControlPrivateOrNoStore(networkResponse)
    ) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const exactMatch = await cache.match(request);
    if (exactMatch) return exactMatch;
    if (!request.url.includes('?')) {
      const pathMatch = await cache.match(pathname);
      if (pathMatch) return pathMatch;
    }
    return buildOfflineHtmlResponse(pathname);
  }
}

async function cacheFirstImmutableAsset(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
      void cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    return new Response('', { status: 504 });
  }
}

async function staleWhileRevalidateAsset(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((networkResponse) => {
      if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
        void cache.put(request, networkResponse.clone());
      }
      return networkResponse;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached;
  }

  const fresh = await networkPromise;
  if (fresh) return fresh;
  return new Response('', { status: 504 });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (
    url.pathname === '/sw.js' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/_next/static/development/') ||
    url.pathname.startsWith('/_next/webpack-hmr') ||
    url.pathname.startsWith('/_next/static/hmr-client')
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    if (isCacheableNavigation(url.pathname)) {
      event.respondWith(networkFirstNavigation(request, url.pathname));
      return;
    }
    event.respondWith(networkOnlyNavigationWithOfflineFallback(request, url.pathname));
    return;
  }

  if (isNeverCachePath(url.pathname)) return;

  if (url.pathname.startsWith(IMMUTABLE_STATIC_PREFIX)) {
    event.respondWith(cacheFirstImmutableAsset(request));
    return;
  }

  if (isStaticAsset(url.pathname)) {
    event.respondWith(staleWhileRevalidateAsset(request, event));
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_PRIVATE_CACHES') {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith('laikona-pages-'))
              .map((key) => caches.delete(key)),
          ),
        ),
    );
  }
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { body: event.data.text() };
  }
  const title =
    typeof data.title === 'string' && data.title.trim()
      ? data.title.trim()
      : 'LAIKONA NAILS';
  const body =
    typeof data.body === 'string' && data.body.trim()
      ? data.body.trim()
      : 'Tienes una actualización reciente en tu agenda.';
  const targetUrl =
    typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//')
      ? data.url
      : '/admin/citas';
  const tag =
    typeof data.tag === 'string' && data.tag.trim()
      ? data.tag.trim()
      : 'laikona-alert';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/brand/laikona-app-192.png',
      badge: '/brand/laikona-app-192.png',
      tag,
      renotify: true,
      data: { url: targetUrl },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/admin/citas';
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (client.url.startsWith(self.location.origin)) {
            return client.focus().then(() => {
              if ('navigate' in client && client.url !== targetUrl) {
                return client.navigate(targetUrl);
              }
              return client;
            });
          }
        }
        return self.clients.openWindow(targetUrl);
      }),
  );
});
