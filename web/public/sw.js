// Service worker mínimo: hace la app instalable y guarda la "cáscara" para abrir rápido.
// Los datos (/api) siempre van a la red. Toda página se guarda como "/" (el panel, o el Bloc en su propia dirección).
const CACHE = "memolucas-v3";
// Lo que llega con «Compartir → Memolucas» (lo lee la página de Documentos y lo borra).
const COMPARTIDO = "memolucas-compartido";
// Los libros guardados para leer sin conexión (los guarda la biblioteca con «Guardar en este dispositivo»).
const LIBROS = "memolucas-libros";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/icono.svg", "/manifest.webmanifest"])));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== COMPARTIDO && k !== LIBROS).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// «Compartir → Memolucas» desde otra app (galería, WhatsApp, archivos): guarda lo recibido y abre Documentos.
async function recibirCompartido(pedido) {
  const datos = await pedido.formData();
  const cache = await caches.open(COMPARTIDO);
  await Promise.all((await cache.keys()).map((k) => cache.delete(k)));
  let i = 0;
  for (const f of datos.getAll("archivos")) {
    if (typeof f === "string") continue;
    const cabeceras = { "content-type": f.type || "application/octet-stream", "x-nombre": encodeURIComponent(f.name || "archivo") };
    await cache.put(`/compartido/${i++}`, new Response(f, { headers: cabeceras }));
  }
  const texto = ["titulo", "texto", "url"].map((k) => datos.get(k)).filter((t) => typeof t === "string" && t.trim()).join("\n");
  if (texto) await cache.put("/compartido/texto", new Response(texto));
  return Response.redirect("/documentos?compartido=1", 303);
}

// Libros: el archivo y la tapa guardados salen del dispositivo; la biblioteca y los datos de cada libro van a la red
// (y se guarda la copia nueva) y sin conexión salen de lo guardado.
async function desdeLibros(pedido, id, parte) {
  const cache = await caches.open(LIBROS);
  if (parte) return (await cache.match(pedido, { ignoreSearch: true })) || fetch(pedido);
  try {
    const r = await fetch(pedido);
    if (r.ok && (!id || (await cache.match(`/api/libros/${id}/archivo`)))) await cache.put(pedido, r.clone());
    return r;
  } catch (err) {
    const guardado = await cache.match(pedido);
    if (guardado) return guardado;
    throw err;
  }
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const libro = e.request.method === "GET" && url.origin === location.origin && url.pathname.match(/^\/api\/libros(?:\/(\d+)(\/archivo|\/portada)?)?$/);
  if (libro) return e.respondWith(desdeLibros(e.request, libro[1], libro[2]));
  if (e.request.method === "POST" && url.origin === location.origin && url.pathname === "/compartir") return e.respondWith(recibirCompartido(e.request));
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api") || url.pathname.startsWith("/health")) return;
  // Red primero; si no hay conexión, lo guardado.
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/fuentes/") || e.request.mode === "navigate")) {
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
