// Personal AI Bot v2 Service Worker
// Strict rule: never cache /api/* responses or approval challenges.
// iOS Safari requirement: every incoming Web Push event MUST immediately display a visible notification.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  const fallback = {
    title: "Personal AI Bot",
    body: "An action or briefing is ready for review.",
    url: "/",
    tag: "personal-ai-bot"
  };

  let payload = fallback;
  try {
    if (event.data) {
      payload = { ...fallback, ...event.data.json() };
    }
  } catch {
    if (event.data) {
      payload = { ...fallback, body: event.data.text() };
    }
  }

  // Always show a visible notification immediately (required by Safari/iOS Web Push)
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      requireInteraction: Boolean(payload.requireInteraction),
      data: { url: payload.url || "/" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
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

self.addEventListener("fetch", (event) => {
  // Never intercept or cache API or SSE requests
  if (event.request.url.includes("/api/")) {
    return;
  }
});
