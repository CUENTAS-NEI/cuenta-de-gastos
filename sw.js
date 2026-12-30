/* Cuenta de gastos — service worker: la app abre al instante, con o sin cobertura.
   Cada versión se guarda entera y de una vez, y la app siempre sale de esa copia.
   IMPORTANTE: al cambiar cualquier archivo hay que subir el número de VERSION; si no, los móviles no lo reciben. */
const VERSION = 'cuenta-de-gastos-v15';
const ARCHIVOS = ['./', 'index.html', 'css/app.css', 'js/core.js', 'js/charts.js', 'js/xlsx.js', 'js/pdf.js', 'js/acceso.js', 'js/presupuesto.js', 'js/analisis.js', 'js/app.js',
  'vendor/pdf-lib.min.js', 'vendor/fuente/fira-Regular.woff', 'vendor/fuente/fira-Medium.woff', 'vendor/fuente/fira-SemiBold.woff',
  'manifest.webmanifest', 'icons/logo.svg', 'icons/logo-192.png', 'icons/logo-512.png', 'icons/logo-apple-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all([
    c.addAll(ARCHIVOS.map(u => new Request(u, { cache: 'reload' }))),
    c.add(new Request('acceso.json', { cache: 'reload' })).catch(() => { }) // puede no existir todavía
  ])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // la API de Google va siempre por red
  if (url.pathname.endsWith('/acceso.json')) { // la llave cifrada: la última que haya; si no hay red, la guardada
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
      if (r.ok) { const copia = r.clone(); e.waitUntil(caches.open(VERSION).then(c => c.put(e.request, copia))); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request, { cache: 'no-cache' })));
});
