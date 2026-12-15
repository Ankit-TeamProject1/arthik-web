// Keeps the app shell available offline. Network first, so an update shows up as soon as you are online.
const V = 'arthik-web-1.1.7';
const SHELL = ['./', 'index.html', 'icons/logo.png', 'css/app.css', 'js/app.js', 'js/config.js', 'js/crypto.js', 'js/dropbox.js', 'js/calc.js', 'js/model.js', 'js/lists.js', 'js/recurring.js', 'js/broker.js', 'js/prices.js', 'js/insights.js', 'js/merge.js', 'js/sheets.js', 'js/jewel.js', 'js/trip.js', 'js/perf.js', 'js/voice.js', 'js/ai.js', 'js/calcbox.js', 'manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.search) return;   // never touch Dropbox calls
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
