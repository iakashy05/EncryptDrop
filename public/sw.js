// Keep OS share data on-device. Only an opaque handoff ID enters the fragment.
const prefix = 'encryptdrop-share-v2-';
async function prune() {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith(prefix) &&
    Date.now() - Number(key.slice(prefix.length).split('-')[0]) > 600000)
    .map(key => caches.delete(key)));
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(Promise.all([self.clients.claim(), prune()])));

async function receive(request) {
  const id = Date.now() + '-' + crypto.randomUUID();
  try {
    await prune();
    const form = await request.formData();
    const storage = await caches.open(prefix + id);
    const files = [];
    for (const file of form.getAll('files')) {
      if (!(file instanceof File)) continue;
      const key = '/__shared_file__/' + files.length;
      await storage.put(key, new Response(file));
      files.push({ key, name: file.name || 'Shared file', type: file.type });
    }
    const text = ['title','text','url'].map(key => form.get(key))
      .filter(value => typeof value === 'string' && value).join('\n');
    await storage.put('/manifest', Response.json({ files, text }));
    return Response.redirect(new URL('/#share=' + id, self.location.origin), 303);
  } catch {
    await caches.delete(prefix + id);
    return Response.redirect(new URL('/#share=failed', self.location.origin), 303);
  }
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(receive(event.request));
  } else if (event.request.mode === 'navigate') {
    event.waitUntil(prune());
  }
});
