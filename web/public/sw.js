// Service worker mínimo: hace la app instalable y guarda la "cáscara" para abrir rápido.
// Los datos (/api) siempre van a la red. Toda página se guarda como "/" (el panel, o el Bloc en su propia dirección).
const CACHE = "memolucas-v3";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/icono.svg", "/manifest.webmanifest"])));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api") || url.pathname.startsWith("/health")) return;
  // Red primero; si no hay conexión, lo guardado.
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok && (url.pathname.startsWith("/assets/") || e.request.mode === "navigate")) {
          const copia = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request.mode === "navigate" ? "/" : e.request, copia));
        }
        return r;
      })
      .catch(() => caches.match(e.request.mode === "navigate" ? "/" : e.request).then((r) => r || Response.error())),
  );
});

// Notificaciones (por ejemplo, si el bot de WhatsApp se cae): llegan aunque el panel esté cerrado.
self.addEventListener("push", (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(
    self.registration.showNotification(d.titulo || "Memolucas", {
      body: d.cuerpo || "",
      icon: "/icono-192.png",
      badge: "/icono-192.png",
      tag: d.etiqueta,
      renotify: !!d.etiqueta,
      data: { url: d.url || "/" },
    }),
  );
});

// Al tocarla: si el panel está abierto, va ahí; si no, lo abre.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/", self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      const abierta = ventanas.find((v) => new URL(v.url).origin === self.location.origin);
      if (abierta) return abierta.focus().then((v) => v.navigate(url));
      return self.clients.openWindow(url);
    }),
  );
});
