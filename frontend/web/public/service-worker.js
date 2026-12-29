// This replacement activates over the old offline worker without caching requests.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.delete('parkpal-v1'),
      self.registration.unregister(),
    ]).then(() => self.clients.claim())
  );
});
