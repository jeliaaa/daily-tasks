// Service worker: shows push notifications, even when no Daily Tasks tab is open.
self.addEventListener("push", (event) => {
  const { title = "Daily Tasks", body = "", url = "/tasks" } = event.data?.json() ?? {};
  event.waitUntil(self.registration.showNotification(title, { body, icon: "/favicon.ico", data: { url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? "/tasks", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window" });
      const same = open.find((c) => c.url === url);
      return same ? same.focus() : self.clients.openWindow(url);
    })(),
  );
});
