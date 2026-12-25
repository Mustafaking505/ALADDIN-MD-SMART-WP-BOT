const SHELL_CACHE = "aladdin-md79-shell-v1";
const PRECACHE_ASSETS = [
  "/manifest.webmanifest",
  "/pwa-192x192.png",
  "/pwa-512x512.png",
  "/pwa-maskable-512x512.png",
  "/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("aladdin-md79-") && k !== SHELL_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws")) return;

  if (PRECACHE_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req))
    );
  }
});

function buildNotificationOptions(payload) {
  return {
    body: payload.body || "Live ALADDIN MD 7T9 status update",
    icon: "/pwa-192x192.png",
    badge: "/pwa-192x192.png",
    vibrate: [180, 70, 180],
    tag: payload.tag || `aladdin-${payload.type || "event"}`,
    renotify: true,
    timestamp: Date.now(),
    data: {
      url: payload.url || "/",
      type: payload.type || "info",
    },
  };
}

self.addEventListener("push", (event) => {
  let payload = {
    title: "ALADDIN MD 7T9",
    body: "New real-time bot event",
    type: "info",
    url: "/",
    tag: "aladdin-md79-event",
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

  event.waitUntil(
    self.registration.showNotification(
      payload.title || "ALADDIN MD 7T9",
      buildNotificationOptions(payload)
    )
  );
});

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || msg.type !== "SHOW_NOTIFICATION") return;
  const payload = msg.payload || {};
  event.waitUntil(
    self.registration.showNotification(
      payload.title || "ALADDIN MD 7T9",
      buildNotificationOptions(payload)
    )
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
