const CACHE_NAME = 'y-grafik-shell-v3';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './sync.js',
  './app.js',
  './manifest.webmanifest',
  './assets/logo.png',
  './assets/apple-touch-icon.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/favicon-32.png',
  './assets/favicon-64.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never cache Supabase API / auth / edge functions / realtime requests
  if (
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('supabase.in') ||
    url.pathname.startsWith('/rest/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/functions/')
  ) {
    return;
  }

  // Only handle same-origin app shell requests
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);

      return fetchPromise.then((res) => res || cached || caches.match('./index.html'));
    })
  );
});

/* ==========================================================================
   Web Push Notifications (iPhone iOS 16.4+ PWA & macOS Safari/Chrome)
   ========================================================================== */
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Y Grafik — Ödeme Hatırlatma',
    body: 'Yaklaşan veya geciken bir ödemen var.',
    url: './?tab=payments&filter=upcoming',
    tag: 'ygrafik-payment-reminder'
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const options = {
    body: payload.body,
    icon: './assets/icon-192.png',
    badge: './assets/favicon-64.png',
    tag: payload.tag || 'ygrafik-payment-reminder',
    renotify: true,
    vibrate: [120, 60, 120],
    data: {
      url: payload.url || './?tab=payments&filter=upcoming'
    }
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './?tab=payments&filter=upcoming';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const fullTarget = new URL(targetUrl, self.registration.scope).href;
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({ type: 'YG_OPEN_URL', url: fullTarget });
          if ('navigate' in client) {
            return client.navigate(fullTarget).then(() => client.focus()).catch(() => client.focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(fullTarget);
      }
    })
  );
});
