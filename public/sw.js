/**
 * EncryptDrop Service Worker (PWA + OS Share Target Handler)
 * Uses network-first fetches so deployments update immediately,
 * and temporarily caches files shared via the OS Share menu.
 */
const SHARE_CACHE = 'encryptdrop-share-target-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Handle POST from OS Share menu (Android / desktop PWA share_target)
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const files = formData.getAll('files').filter((f) => f && typeof f !== 'string');
          const title = formData.get('title') || '';
          const text = formData.get('text') || '';
          const sharedUrl = formData.get('url') || '';

          if (files.length > 0) {
            const cache = await caches.open(SHARE_CACHE);
            const manifest = [];
            for (let i = 0; i < files.length; i++) {
              const file = files[i];
              const key = `/__shared_file__/${i}`;
              await cache.put(
                key,
                new Response(file, {
                  headers: {
                    'Content-Type': file.type || 'application/octet-stream',
                    'X-File-Name': encodeURIComponent(file.name || `shared_${i}`)
                  }
                })
              );
              manifest.push({ key, name: file.name || `shared_${i}`, type: file.type || 'application/octet-stream' });
            }
            await cache.put(
              '/__shared_manifest__',
              new Response(JSON.stringify(manifest), {
                headers: { 'Content-Type': 'application/json' }
              })
            );
          }

          const redirectParams = new URLSearchParams();
          if (files.length > 0) redirectParams.set('shared', '1');
          if (title) redirectParams.set('shared_title', String(title));
          if (text) redirectParams.set('shared_text', String(text));
          if (sharedUrl) redirectParams.set('shared_url', String(sharedUrl));

          return Response.redirect(`/?${redirectParams.toString()}`, 303);
        } catch (err) {
          return Response.redirect('/', 303);
        }
      })()
    );
  }
});
