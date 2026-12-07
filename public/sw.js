const CACHE_NAME = 'bar-manager-shell-v1';
const BUILD_FILES = 'BM_OFFLINE_FILES_PLACEHOLDER';
const SHELL_FILES = Array.isArray(BUILD_FILES)
  ? BUILD_FILES
  : [];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      cache.addAll(SHELL_FILES)
    )
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key =>
            key.startsWith('bar-manager-shell-') &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      )
    )
  );
});

self.addEventListener('push', event => {
  let data;
  try {
    data = event.data?.json();
  } catch {
    data = undefined;
  }
  event.waitUntil(self.registration.showNotification('Bar Manager', {
    body: typeof data?.body === 'string' ? data.body : 'У вас новое уведомление.',
    icon: '/icons/icon-192.png',
    silent: data?.silent !== false,
    data: { path: data?.path === '/writeoffs' ? '/writeoffs' : '/home' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = event.notification.data?.path === '/writeoffs' ? '/writeoffs' : '/home';
  const url = new URL(path, self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
    const existing = clients.find(client => client.url === url);
    if (existing) return existing.focus();
    return self.clients.openWindow(url);
  }));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // Version checks must always use the network.
  if (url.pathname === '/version.json') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then(response => {
          if (response.status < 500) return response;
          throw new Error(`Navigation returned ${response.status}`);
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const path = url.pathname.replace(/\/$/, '') || '/';

          const candidates = [
            request,
            path,
            path + '.html',
            path + '/index.html',
          ];

          if (/^\/recipes\/\d+$/.test(path)) {
            candidates.push('/recipes/[id].html');
          }

          candidates.push('/');

          for (const candidate of candidates) {
            const cached = await cache.match(candidate, {
              ignoreSearch: true,
            });

            if (cached) return cached;
          }

          return new Response(
            'Нет подключения к интернету.',
            { status: 503 }
          );
        })
    );

    return;
  }

  if (
    url.pathname.startsWith('/_expo/static/') ||
    url.pathname.startsWith('/assets/') ||
    SHELL_FILES.includes(url.pathname)
  ) {
    const isScript = request.destination === 'script' || url.pathname.startsWith('/_expo/static/js/');
    const isUsable = response => response.ok && (!isScript ||
      /(?:java|ecma)script/i.test(response.headers.get('content-type') || ''));
    event.respondWith(
      caches.open(CACHE_NAME).then(async cache => {
        const cached = await cache.match(request);
        if (cached && isUsable(cached)) return cached;

        const response = await fetch(request, cached ? { cache: 'reload' } : {});

        if (isUsable(response)) {
          await cache.put(request, response.clone());
        } else if (isScript && response.ok) {
          return new Response('Не удалось загрузить файл приложения.', { status: 502 });
        }

        return response;
      })
    );
  }
});
