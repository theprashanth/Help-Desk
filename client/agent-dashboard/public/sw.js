/* Background script for the dashboard's web notifications (Settings › Notifications › Notify me on this device).
   Shows what the server pushes, unless the dashboard is open and in front (it alerts on its own then),
   and opens the conversation when a notification is tapped. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'New activity', body: event.data && event.data.text() }; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // The dashboard is open and in front: it plays its own sound and alerts, so don't double up
    if (data.tag !== 'test' && wins.some(w => w.visibilityState === 'visible' && w.focused)) return;
    await self.registration.showNotification(data.title || 'New activity', {
      body: data.body || '',
      tag: data.tag,
      renotify: !!data.tag,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: data.url || '/agent/inbox' },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/agent/inbox', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find(w => new URL(w.url).pathname.startsWith('/agent'));
    if (win) { win.postMessage({ type: 'open-url', url }); await win.focus().catch(() => {}); return; }
    await self.clients.openWindow(url);
  })());
});
