// OMARI push notification service worker.
// Two jobs only: show the OS notification when a push arrives, and focus (or
// open) the app to the right page when it's clicked. Everything else about
// notifications (creating them, the in-app bell) is handled by the main app;
// this file exists purely because the Push API requires an active service
// worker to receive a push event at all -- it has no other role here (no
// asset caching / offline support).

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = { title: 'OMARI', body: 'You have a new notification.', url: '/' };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch (err) {
    // Not JSON for some reason -- fall back to the default text above rather
    // than dropping the notification entirely.
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/favicon-192.png',
      badge: '/favicon-48.png',
      data: { url: data.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // Reuse an already-open OMARI tab if there is one, rather than always
      // spawning a new one -- navigates it to the notification's own target
      // first so a click while the app is already open still lands correctly.
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
